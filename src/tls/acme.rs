//! RFC 8555 ACME v2 HTTP-01 challenge store, renewal window calculation, and
//! live ACME v2 directory/account/order/authorization/finalize client.

use std::collections::HashMap;
use std::fs;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::core::{config::TlsConfig, MailoxError, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::tls::cert::CertificateStore;

/// Thread-safe store for active ACME HTTP-01 challenge tokens
/// served at `GET /.well-known/acme-challenge/{token}`.
#[derive(Default)]
pub struct AcmeChallengeStore {
    tokens: RwLock<HashMap<String, String>>,
}

impl AcmeChallengeStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&self, token: impl Into<String>, key_authorization: impl Into<String>) {
        if let Ok(mut guard) = self.tokens.write() {
            guard.insert(token.into(), key_authorization.into());
        }
    }

    pub fn get(&self, token: &str) -> Option<String> {
        self.tokens.read().ok().and_then(|g| g.get(token).cloned())
    }

    pub fn remove(&self, token: &str) {
        if let Ok(mut guard) = self.tokens.write() {
            guard.remove(token);
        }
    }
}

/// Returns `true` if a certificate expiring at `not_after` falls inside the
/// configured ACME renewal window (`cfg.renew_before_days`).
pub fn needs_renewal(not_after: DateTime<Utc>, cfg: &TlsConfig, now: DateTime<Utc>) -> bool {
    let threshold = now + ChronoDuration::days(i64::from(cfg.renew_before_days));
    not_after <= threshold
}

/// Issued certificate PEM material returned by `AcmeClient::issue_http01`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AcmeIssuedCert {
    pub primary_domain: String,
    pub domains: Vec<String>,
    pub fullchain_pem: String,
    pub privkey_pem: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_field_names)]
struct AcmeDirectory {
    new_nonce: String,
    new_account: String,
    new_order: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AcmeOrderResponse {
    status: String,
    #[serde(default)]
    authorizations: Vec<String>,
    finalize: String,
    certificate: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AcmeAuthzResponse {
    challenges: Vec<AcmeChallenge>,
}

#[derive(Debug, Deserialize)]
struct AcmeChallenge {
    #[serde(rename = "type")]
    kind: String,
    url: String,
    token: String,
}

/// RFC 8555 ACME v2 HTTP-01 client using Ed25519 JWS (RFC 7515) signing.
pub struct AcmeClient {
    directory_url: String,
    contact_email: Option<String>,
    account_key: SigningKey,
    challenges: Arc<AcmeChallengeStore>,
    http: reqwest::Client,
}

impl AcmeClient {
    pub fn new(
        directory_url: impl Into<String>,
        contact_email: Option<String>,
        challenges: Arc<AcmeChallengeStore>,
    ) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            directory_url: directory_url.into(),
            contact_email,
            account_key: SigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng)),
            challenges,
            http,
        }
    }

    fn jwk(&self) -> serde_json::Value {
        let x = B64URL.encode(self.account_key.verifying_key().as_bytes());
        serde_json::json!({
            "crv": "Ed25519",
            "kty": "OKP",
            "x": x,
        })
    }

    /// Compute RFC 7638 JWK thumbprint for HTTP-01 key authorization (`token.thumbprint`).
    pub fn jwk_thumbprint(&self) -> String {
        let x = B64URL.encode(self.account_key.verifying_key().as_bytes());
        let canonical = format!(r#"{{"crv":"Ed25519","kty":"OKP","x":"{x}"}}"#);
        B64URL.encode(Sha256::digest(canonical.as_bytes()))
    }

    fn sign_jws(
        &self,
        url: &str,
        nonce: &str,
        kid: Option<&str>,
        payload: Option<&serde_json::Value>,
    ) -> Result<serde_json::Value> {
        let mut protected = serde_json::Map::new();
        protected.insert("alg".into(), serde_json::Value::String("EdDSA".into()));
        protected.insert("nonce".into(), serde_json::Value::String(nonce.into()));
        protected.insert("url".into(), serde_json::Value::String(url.into()));
        if let Some(k) = kid {
            protected.insert("kid".into(), serde_json::Value::String(k.into()));
        } else {
            protected.insert("jwk".into(), self.jwk());
        }

        let protected_b64 = B64URL.encode(
            serde_json::to_vec(&protected)
                .map_err(|e| MailoxError::Tls(format!("JWS header serialize failed: {e}")))?,
        );
        let payload_b64 = match payload {
            Some(v) => B64URL.encode(
                serde_json::to_vec(v)
                    .map_err(|e| MailoxError::Tls(format!("JWS payload serialize failed: {e}")))?,
            ),
            None => String::new(),
        };

        let signing_input = format!("{protected_b64}.{payload_b64}");
        let sig = self.account_key.sign(signing_input.as_bytes());
        Ok(serde_json::json!({
            "protected": protected_b64,
            "payload": payload_b64,
            "signature": B64URL.encode(sig.to_bytes()),
        }))
    }

    async fn fetch_nonce(&self, new_nonce_url: &str) -> Result<String> {
        let resp = self
            .http
            .head(new_nonce_url)
            .send()
            .await
            .map_err(|e| MailoxError::Tls(format!("ACME newNonce failed: {e}")))?;
        resp.headers()
            .get("replay-nonce")
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string)
            .ok_or_else(|| MailoxError::Tls("ACME response missing Replay-Nonce header".into()))
    }

    async fn post_jws(
        &self,
        url: &str,
        nonce: &mut String,
        kid: Option<&str>,
        payload: Option<&serde_json::Value>,
    ) -> Result<reqwest::Response> {
        let body = self.sign_jws(url, nonce, kid, payload)?;
        let resp = self
            .http
            .post(url)
            .header("Content-Type", "application/jose+json")
            .json(&body)
            .send()
            .await
            .map_err(|e| MailoxError::Tls(format!("ACME POST {url} failed: {e}")))?;
        if let Some(next_nonce) = resp
            .headers()
            .get("replay-nonce")
            .and_then(|v| v.to_str().ok())
        {
            *nonce = next_nonce.to_string();
        }
        if !resp.status().is_success() {
            return Err(MailoxError::Tls(format!(
                "ACME POST {url} returned HTTP {}",
                resp.status()
            )));
        }
        Ok(resp)
    }

    /// Execute a complete RFC 8555 ACME v2 HTTP-01 issuance flow for `domains`,
    /// automatically registering/cleaning up HTTP-01 challenges in `AcmeChallengeStore`
    /// and persisting `fullchain.pem` + `privkey.pem` if `store` is provided.
    pub async fn issue_http01(
        &self,
        domains: &[String],
        store: Option<&CertificateStore>,
    ) -> Result<AcmeIssuedCert> {
        if domains.is_empty() {
            return Err(MailoxError::Validation(
                "at least one domain is required for ACME issuance".into(),
            ));
        }

        let directory: AcmeDirectory = self
            .http
            .get(&self.directory_url)
            .send()
            .await
            .map_err(|e| MailoxError::Tls(format!("ACME directory fetch failed: {e}")))?
            .json()
            .await
            .map_err(|e| MailoxError::Tls(format!("invalid ACME directory JSON: {e}")))?;

        let mut nonce = self.fetch_nonce(&directory.new_nonce).await?;

        // 1. Register or locate account
        let mut acct_payload = serde_json::json!({ "termsOfServiceAgreed": true });
        if let Some(ref email) = self.contact_email {
            acct_payload["contact"] = serde_json::json!([format!("mailto:{email}")]);
        }
        let acct_resp = self
            .post_jws(
                &directory.new_account,
                &mut nonce,
                None,
                Some(&acct_payload),
            )
            .await?;
        let account_kid = acct_resp
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string)
            .ok_or_else(|| MailoxError::Tls("ACME newAccount missing Location header".into()))?;

        // 2. Create order
        let identifiers: Vec<serde_json::Value> = domains
            .iter()
            .map(|d| serde_json::json!({ "type": "dns", "value": d.trim().to_ascii_lowercase() }))
            .collect();
        let order_resp = self
            .post_jws(
                &directory.new_order,
                &mut nonce,
                Some(&account_kid),
                Some(&serde_json::json!({ "identifiers": identifiers })),
            )
            .await?;
        let order_url = order_resp
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string);
        let mut order: AcmeOrderResponse = order_resp
            .json()
            .await
            .map_err(|e| MailoxError::Tls(format!("invalid ACME order JSON: {e}")))?;

        // 3. Complete HTTP-01 challenges
        let thumbprint = self.jwk_thumbprint();
        let mut active_tokens = Vec::new();
        for authz_url in &order.authorizations {
            let authz: AcmeAuthzResponse = self
                .post_jws(authz_url, &mut nonce, Some(&account_kid), None)
                .await?
                .json()
                .await
                .map_err(|e| MailoxError::Tls(format!("invalid ACME authz JSON: {e}")))?;
            let chall = authz
                .challenges
                .into_iter()
                .find(|c| c.kind == "http-01")
                .ok_or_else(|| MailoxError::Tls(format!("no http-01 challenge in {authz_url}")))?;

            let key_auth = format!("{}.{thumbprint}", chall.token);
            self.challenges.insert(chall.token.clone(), key_auth);
            active_tokens.push(chall.token.clone());

            let _ = self
                .post_jws(
                    &chall.url,
                    &mut nonce,
                    Some(&account_kid),
                    Some(&serde_json::json!({})),
                )
                .await?;
        }

        // 4. Generate PKCS#10 CSR + private key using rcgen
        let mut params = rcgen::CertificateParams::new(domains.to_vec())
            .map_err(|e| MailoxError::Tls(format!("CSR params failed: {e}")))?;
        params.distinguished_name.push(
            rcgen::DnType::CommonName,
            domains[0].trim().to_ascii_lowercase(),
        );
        let key_pair = rcgen::KeyPair::generate()
            .map_err(|e| MailoxError::Tls(format!("CSR keypair generation failed: {e}")))?;
        let csr = params
            .serialize_request(&key_pair)
            .map_err(|e| MailoxError::Tls(format!("CSR serialization failed: {e}")))?;
        let csr_b64 = B64URL.encode(csr.der());

        // 5. Finalize order
        let fin_resp = self
            .post_jws(
                &order.finalize,
                &mut nonce,
                Some(&account_kid),
                Some(&serde_json::json!({ "csr": csr_b64 })),
            )
            .await?;
        order = fin_resp
            .json()
            .await
            .map_err(|e| MailoxError::Tls(format!("invalid ACME finalize JSON: {e}")))?;

        // Clean up challenge tokens
        for tok in active_tokens {
            self.challenges.remove(&tok);
        }

        // Poll order if certificate URL isn't immediately ready
        if order.certificate.is_none() {
            if let Some(ref url) = order_url {
                for _ in 0..5 {
                    let polled: AcmeOrderResponse = self
                        .post_jws(url, &mut nonce, Some(&account_kid), None)
                        .await?
                        .json()
                        .await
                        .map_err(|e| MailoxError::Tls(format!("ACME poll JSON failed: {e}")))?;
                    order = polled;
                    if order.certificate.is_some() || order.status == "invalid" {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        }

        let cert_url = order.certificate.ok_or_else(|| {
            MailoxError::Tls(format!(
                "ACME order did not yield a certificate (status={})",
                order.status
            ))
        })?;

        let fullchain_pem = self
            .post_jws(&cert_url, &mut nonce, Some(&account_kid), None)
            .await?
            .text()
            .await
            .map_err(|e| MailoxError::Tls(format!("failed to download certificate PEM: {e}")))?;
        let privkey_pem = key_pair.serialize_pem();
        let primary_domain = domains[0].trim().to_ascii_lowercase();

        if let Some(cert_store) = store {
            let info = cert_store.resolve_domain(&primary_domain);
            if let Some(parent) = info.cert_path.parent() {
                fs::create_dir_all(parent).map_err(|e| {
                    MailoxError::Tls(format!("failed to create cert directory: {e}"))
                })?;
            }
            fs::write(&info.cert_path, &fullchain_pem)
                .map_err(|e| MailoxError::Tls(format!("failed to write fullchain.pem: {e}")))?;
            fs::write(&info.key_path, &privkey_pem)
                .map_err(|e| MailoxError::Tls(format!("failed to write privkey.pem: {e}")))?;
        }

        Ok(AcmeIssuedCert {
            primary_domain,
            domains: domains.to_vec(),
            fullchain_pem,
            privkey_pem,
        })
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        http::{HeaderMap, HeaderValue, StatusCode},
        routing::{get, head, post},
        Json, Router,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[test]
    fn acme_challenge_store_roundtrip() {
        let store = AcmeChallengeStore::new();
        store.insert("tok123", "tok123.thumbprint");
        assert_eq!(store.get("tok123").as_deref(), Some("tok123.thumbprint"));
        store.remove("tok123");
        assert!(store.get("tok123").is_none());
    }

    #[test]
    fn renewal_window_detection() {
        let cfg = TlsConfig {
            renew_before_days: 30,
            ..TlsConfig::default()
        };
        let now = Utc::now();
        assert!(needs_renewal(now + ChronoDuration::days(10), &cfg, now));
        assert!(!needs_renewal(now + ChronoDuration::days(60), &cfg, now));
    }

    #[tokio::test]
    async fn acme_v2_http01_full_issuance_flow_succeeds() {
        let challenges = Arc::new(AcmeChallengeStore::new());
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let base = format!("http://{addr}");

        let base_dir = base.clone();
        let base_acct = base.clone();
        let base_ord = base.clone();
        let base_authz = base.clone();
        let base_fin = base.clone();
        let chal_verify = Arc::clone(&challenges);

        let app = Router::new()
            .route(
                "/directory",
                get(move || {
                    let b = base_dir.clone();
                    async move {
                        Json(serde_json::json!({
                            "newNonce": format!("{b}/new-nonce"),
                            "newAccount": format!("{b}/new-acct"),
                            "newOrder": format!("{b}/new-order"),
                        }))
                    }
                }),
            )
            .route(
                "/new-nonce",
                head(|| async {
                    let mut h = HeaderMap::new();
                    h.insert("replay-nonce", HeaderValue::from_static("nonce-1"));
                    (StatusCode::OK, h)
                }),
            )
            .route(
                "/new-acct",
                post(move || {
                    let b = base_acct.clone();
                    async move {
                        let mut h = HeaderMap::new();
                        h.insert("replay-nonce", HeaderValue::from_static("nonce-2"));
                        h.insert(
                            "location",
                            HeaderValue::from_str(&format!("{b}/acct/1")).expect("hdr"),
                        );
                        (
                            StatusCode::CREATED,
                            h,
                            Json(serde_json::json!({"status": "valid"})),
                        )
                    }
                }),
            )
            .route(
                "/new-order",
                post(move || {
                    let b = base_ord.clone();
                    async move {
                        let mut h = HeaderMap::new();
                        h.insert("replay-nonce", HeaderValue::from_static("nonce-3"));
                        h.insert(
                            "location",
                            HeaderValue::from_str(&format!("{b}/order/1")).expect("hdr"),
                        );
                        (
                            StatusCode::CREATED,
                            h,
                            Json(serde_json::json!({
                                "status": "pending",
                                "authorizations": [format!("{b}/authz/1")],
                                "finalize": format!("{b}/finalize/1"),
                            })),
                        )
                    }
                }),
            )
            .route(
                "/authz/1",
                post(move || {
                    let b = base_authz.clone();
                    async move {
                        let mut h = HeaderMap::new();
                        h.insert("replay-nonce", HeaderValue::from_static("nonce-4"));
                        (
                            StatusCode::OK,
                            h,
                            Json(serde_json::json!({
                                "status": "pending",
                                "challenges": [{
                                    "type": "http-01",
                                    "url": format!("{b}/chall/1"),
                                    "token": "test-token-xyz",
                                }]
                            })),
                        )
                    }
                }),
            )
            .route(
                "/chall/1",
                post(move || {
                    let cv = Arc::clone(&chal_verify);
                    async move {
                        assert!(cv.get("test-token-xyz").is_some());
                        let mut h = HeaderMap::new();
                        h.insert("replay-nonce", HeaderValue::from_static("nonce-5"));
                        (
                            StatusCode::OK,
                            h,
                            Json(serde_json::json!({"status": "valid"})),
                        )
                    }
                }),
            )
            .route(
                "/finalize/1",
                post(move || {
                    let b = base_fin.clone();
                    async move {
                        let mut h = HeaderMap::new();
                        h.insert("replay-nonce", HeaderValue::from_static("nonce-6"));
                        (
                            StatusCode::OK,
                            h,
                            Json(serde_json::json!({
                                "status": "valid",
                                "authorizations": [],
                                "finalize": format!("{b}/finalize/1"),
                                "certificate": format!("{b}/cert/1"),
                            })),
                        )
                    }
                }),
            )
            .route(
                "/cert/1",
                post(|| async {
                    let cert = rcgen::generate_simple_self_signed(vec!["mail.acme.test".into()])
                        .expect("self-signed");
                    let mut h = HeaderMap::new();
                    h.insert("replay-nonce", HeaderValue::from_static("nonce-7"));
                    (StatusCode::OK, h, cert.cert.pem())
                }),
            );

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let tmp = tempfile::tempdir().expect("tempdir");
        let cert_store = CertificateStore::new(tmp.path());
        let client = AcmeClient::new(
            format!("{base}/directory"),
            Some("ops@acme.test".into()),
            Arc::clone(&challenges),
        );

        let issued = client
            .issue_http01(&["mail.acme.test".into()], Some(&cert_store))
            .await
            .expect("issue cert");
        assert_eq!(issued.primary_domain, "mail.acme.test");
        assert!(issued.fullchain_pem.contains("BEGIN CERTIFICATE"));
        assert!(issued.privkey_pem.contains("BEGIN PRIVATE KEY"));
        assert!(cert_store.resolve_domain("mail.acme.test").exists);
        // Challenge token cleaned up after issuance
        assert!(challenges.get("test-token-xyz").is_none());
    }
}
