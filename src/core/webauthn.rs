//! Real WebAuthn/FIDO2 verification (W3C WebAuthn Level 2), replacing the
//! previous raw-Ed25519-over-challenge scheme that no browser or
//! authenticator could use.
//!
//! Supported: attestation formats `none` and `packed` (self-attestation),
//! credential algorithms ES256 (-7, the browser default), EdDSA (-8), and
//! RS256 (-257). `packed` with an x5c certificate chain is rejected with a
//! clear error (certificate-chain validation is a documented follow-up);
//! browsers using platform authenticators with `attestation: "none"`
//! (what mailox requests) work today.
//!
//! Verification performed: clientDataJSON type/challenge/origin,
//! rpIdHash == SHA-256(rp_id), UP flag (UV when required), attested
//! credential data parsing, COSE public key extraction, assertion
//! signature over `authenticatorData || SHA-256(clientDataJSON)`, and
//! monotonic sign-count replay protection.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use ed25519_dalek::{Signature as EdSignature, Verifier, VerifyingKey as EdVerifyingKey};
use rsa::{pkcs1v15::Pkcs1v15Sign, BoxedUint, PublicKey};
use sha2::{Digest, Sha256};

use crate::core::error::{MailoxError, Result};

/// Verified registration result.
#[derive(Debug, Clone)]
pub struct RegistrationOutcome {
    pub credential_id_b64: String,
    /// Raw COSE public key CBOR, base64url — stored as the credential key.
    pub cose_public_key_b64: String,
    pub sign_count: u32,
    pub user_verified: bool,
}

/// Verified assertion result.
#[derive(Debug, Clone)]
pub struct AssertionOutcome {
    pub sign_count: u32,
    pub user_verified: bool,
}

/// Build an rsa `BoxedUint` from big-endian bytes (COSE RSA `n`/`e`).
fn boxed_uint_from_be_bytes(bytes: &[u8]) -> BoxedUint {
    let mut words = Vec::with_capacity(bytes.len().div_ceil(8));
    for chunk in bytes.rchunks(8) {
        let mut word = 0u64;
        for &byte in chunk {
            word = (word << 8) | u64::from(byte);
        }
        words.push(word);
    }
    if words.is_empty() {
        words.push(0);
    }
    BoxedUint::from_words(words)
}

fn validation(msg: impl Into<String>) -> MailoxError {
    MailoxError::Validation(msg.into())
}

pub fn b64url_decode(input: &str) -> Result<Vec<u8>> {
    B64URL
        .decode(input.trim())
        .map_err(|e| validation(format!("invalid base64url: {e}")))
}

pub fn b64url_encode(bytes: &[u8]) -> String {
    B64URL.encode(bytes)
}

// --- Minimal CBOR decoder (maps with int/text keys, bytes, text, ints) ---

#[derive(Debug, Clone, PartialEq)]
enum Cbor {
    Int(i64),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Bool(bool),
    Null,
}

impl Cbor {
    fn get_int(&self, key: i64) -> Option<&Cbor> {
        match self {
            Cbor::Map(entries) => entries
                .iter()
                .find(|(k, _)| *k == Cbor::Int(key))
                .map(|(_, v)| v),
            _ => None,
        }
    }
    fn get_text(&self, key: &str) -> Option<&Cbor> {
        match self {
            Cbor::Map(entries) => entries
                .iter()
                .find(|(k, _)| matches!(k, Cbor::Text(t) if t == key))
                .map(|(_, v)| v),
            _ => None,
        }
    }
    fn as_bytes(&self) -> Option<&[u8]> {
        match self {
            Cbor::Bytes(b) => Some(b),
            _ => None,
        }
    }
    fn as_int(&self) -> Option<i64> {
        match self {
            Cbor::Int(i) => Some(*i),
            _ => None,
        }
    }
    fn as_text(&self) -> Option<&str> {
        match self {
            Cbor::Text(t) => Some(t),
            _ => None,
        }
    }
}

fn cbor_parse(data: &[u8], offset: usize) -> Result<(Cbor, usize)> {
    let first = *data
        .get(offset)
        .ok_or_else(|| validation("truncated CBOR"))?;
    let major = first >> 5;
    let minor = first & 0x1f;
    let (arg, mut pos) = match minor {
        0..=23 => (u64::from(minor), offset + 1),
        24 => (
            u64::from(
                *data
                    .get(offset + 1)
                    .ok_or_else(|| validation("truncated CBOR"))?,
            ),
            offset + 2,
        ),
        25 => {
            let b = data
                .get(offset + 1..offset + 3)
                .ok_or_else(|| validation("truncated CBOR"))?;
            (u64::from(u16::from_be_bytes([b[0], b[1]])), offset + 3)
        }
        26 => {
            let b = data
                .get(offset + 1..offset + 5)
                .ok_or_else(|| validation("truncated CBOR"))?;
            (
                u64::from(u32::from_be_bytes([b[0], b[1], b[2], b[3]])),
                offset + 5,
            )
        }
        27 => {
            let b = data
                .get(offset + 1..offset + 9)
                .ok_or_else(|| validation("truncated CBOR"))?;
            (
                u64::from_be_bytes(b.try_into().expect("8 bytes")),
                offset + 9,
            )
        }
        _ => return Err(validation("unsupported CBOR additional information")),
    };
    let len = usize::try_from(arg).map_err(|_| validation("CBOR length overflow"))?;
    match major {
        0 => Ok((
            Cbor::Int(i64::try_from(arg).map_err(|_| validation("CBOR int overflow"))?),
            pos,
        )),
        1 => Ok((
            Cbor::Int(-1 - i64::try_from(arg).map_err(|_| validation("CBOR int overflow"))?),
            pos,
        )),
        2 | 3 => {
            let end = pos
                .checked_add(len)
                .filter(|e| *e <= data.len())
                .ok_or_else(|| validation("truncated CBOR string"))?;
            let slice = &data[pos..end];
            pos = end;
            if major == 2 {
                Ok((Cbor::Bytes(slice.to_vec()), pos))
            } else {
                let text = std::str::from_utf8(slice)
                    .map_err(|_| validation("CBOR text is not UTF-8"))?
                    .to_string();
                Ok((Cbor::Text(text), pos))
            }
        }
        4 => {
            let mut items = Vec::with_capacity(len.min(1024));
            for _ in 0..len {
                let (item, next) = cbor_parse(data, pos)?;
                items.push(item);
                pos = next;
            }
            Ok((Cbor::Array(items), pos))
        }
        5 => {
            let mut entries = Vec::with_capacity(len.min(1024));
            for _ in 0..len {
                let (k, next) = cbor_parse(data, pos)?;
                let (v, next) = cbor_parse(data, next)?;
                entries.push((k, v));
                pos = next;
            }
            Ok((Cbor::Map(entries), pos))
        }
        7 => match minor {
            20 => Ok((Cbor::Bool(false), pos)),
            21 => Ok((Cbor::Bool(true), pos)),
            22 => Ok((Cbor::Null, pos)),
            _ => Err(validation("unsupported CBOR simple/float value")),
        },
        _ => Err(validation("unsupported CBOR major type")),
    }
}

// --- clientDataJSON + authenticatorData ---

struct ClientData {
    challenge_b64: String,
    origin: String,
}

fn parse_client_data(raw: &[u8], expected_type: &str) -> Result<ClientData> {
    let value: serde_json::Value = serde_json::from_slice(raw)
        .map_err(|e| validation(format!("invalid clientDataJSON: {e}")))?;
    let ty = value
        .get("type")
        .and_then(|v| v.as_str())
        .ok_or_else(|| validation("clientDataJSON missing type"))?;
    if ty != expected_type {
        return Err(validation(format!(
            "clientDataJSON type '{ty}' != '{expected_type}'"
        )));
    }
    if value
        .get("crossOrigin")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        return Err(validation("cross-origin WebAuthn ceremonies are rejected"));
    }
    Ok(ClientData {
        challenge_b64: value
            .get("challenge")
            .and_then(|v| v.as_str())
            .ok_or_else(|| validation("clientDataJSON missing challenge"))?
            .to_string(),
        origin: value
            .get("origin")
            .and_then(|v| v.as_str())
            .ok_or_else(|| validation("clientDataJSON missing origin"))?
            .to_string(),
    })
}

fn check_client_data(
    raw: &[u8],
    expected_type: &str,
    expected_challenge_b64: &str,
    allowed_origins: &[String],
) -> Result<()> {
    let client = parse_client_data(raw, expected_type)?;
    // Compare decoded challenge bytes so padding differences cannot bypass.
    let presented = b64url_decode(&client.challenge_b64)?;
    let expected = b64url_decode(expected_challenge_b64)?;
    if presented != expected {
        return Err(MailoxError::Unauthorized(
            "WebAuthn challenge mismatch".into(),
        ));
    }
    if !allowed_origins
        .iter()
        .any(|o| o.trim_end_matches('/') == client.origin.trim_end_matches('/'))
    {
        return Err(MailoxError::Unauthorized(format!(
            "WebAuthn origin '{}' is not allowed",
            client.origin
        )));
    }
    Ok(())
}

struct AuthData {
    flags: u8,
    sign_count: u32,
    attested: Option<AttestedCredential>,
}

struct AttestedCredential {
    credential_id: Vec<u8>,
    cose_key_raw: Vec<u8>,
    cose_key: Cbor,
}

fn parse_auth_data(raw: &[u8], rp_id: &str) -> Result<AuthData> {
    if raw.len() < 37 {
        return Err(validation("authenticatorData too short"));
    }
    let rp_hash = &raw[0..32];
    if rp_hash != Sha256::digest(rp_id.as_bytes()).as_slice() {
        return Err(MailoxError::Unauthorized(
            "WebAuthn rpIdHash mismatch".into(),
        ));
    }
    let flags = raw[32];
    if flags & 0x01 == 0 {
        return Err(MailoxError::Unauthorized(
            "WebAuthn user-presence flag not set".into(),
        ));
    }
    let sign_count = u32::from_be_bytes([raw[33], raw[34], raw[35], raw[36]]);
    let mut attested = None;
    if flags & 0x40 != 0 {
        // Attested credential data: aaguid(16) || credIdLen(2) || credId || COSE key
        if raw.len() < 37 + 18 {
            return Err(validation("attested credential data truncated"));
        }
        let cred_len = usize::from(u16::from_be_bytes([raw[53], raw[54]]));
        let cred_start: usize = 55;
        let cred_end = cred_start
            .checked_add(cred_len)
            .filter(|e| *e <= raw.len())
            .ok_or_else(|| validation("credential ID truncated"))?;
        let credential_id = raw[cred_start..cred_end].to_vec();
        let (cose_key, cose_end) = cbor_parse(raw, cred_end)?;
        attested = Some(AttestedCredential {
            credential_id,
            cose_key_raw: raw[cred_end..cose_end].to_vec(),
            cose_key,
        });
    }
    Ok(AuthData {
        flags,
        sign_count,
        attested,
    })
}

// --- COSE key signature verification ---

fn verify_cose_signature(cose_key: &Cbor, signed: &[u8], signature: &[u8]) -> Result<bool> {
    let alg = cose_key
        .get_int(3)
        .and_then(Cbor::as_int)
        .ok_or_else(|| validation("COSE key missing alg (3)"))?;
    match alg {
        -7 => {
            // ES256: EC2 key, x=-2, y=-3, curve P-256 (1)
            let x = cose_key
                .get_int(-2)
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("ES256 COSE key missing x"))?;
            let y = cose_key
                .get_int(-3)
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("ES256 COSE key missing y"))?;
            if x.len() != 32 || y.len() != 32 {
                return Err(validation("ES256 coordinates must be 32 bytes"));
            }
            let mut point = Vec::with_capacity(65);
            point.push(0x04);
            point.extend_from_slice(x);
            point.extend_from_slice(y);
            let verifying = p256::ecdsa::VerifyingKey::from_sec1_bytes(&point)
                .map_err(|e| validation(format!("invalid ES256 public key: {e}")))?;
            let sig = p256::ecdsa::Signature::from_der(signature)
                .map_err(|e| validation(format!("invalid ES256 DER signature: {e}")))?;
            Ok(
                <p256::ecdsa::VerifyingKey as p256::ecdsa::signature::Verifier<_>>::verify(
                    &verifying, signed, &sig,
                )
                .is_ok(),
            )
        }
        -8 => {
            // EdDSA: OKP key, x=-2
            let x = cose_key
                .get_int(-2)
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("EdDSA COSE key missing x"))?;
            let key_arr: [u8; 32] = x
                .try_into()
                .map_err(|_| validation("Ed25519 key must be 32 bytes"))?;
            let verifying = EdVerifyingKey::from_bytes(&key_arr)
                .map_err(|e| validation(format!("invalid Ed25519 key: {e}")))?;
            let sig_arr: [u8; 64] = signature
                .try_into()
                .map_err(|_| validation("Ed25519 signature must be 64 bytes"))?;
            Ok(verifying
                .verify(signed, &EdSignature::from_bytes(&sig_arr))
                .is_ok())
        }
        -257 => {
            // RS256: RSA key, n=-1, e=-2
            let n = cose_key
                .get_int(-1)
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("RS256 COSE key missing n"))?;
            let e = cose_key
                .get_int(-2)
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("RS256 COSE key missing e"))?;
            let public = PublicKey::new(boxed_uint_from_be_bytes(n), boxed_uint_from_be_bytes(e))
                .map_err(|err| validation(format!("invalid RSA public key: {err}")))?;
            let hashed = Sha256::digest(signed);
            Ok(public
                .verify(Pkcs1v15Sign::new::<rsa::sha2::Sha256>(), &hashed, signature)
                .is_ok())
        }
        other => Err(validation(format!(
            "unsupported WebAuthn COSE algorithm {other} (supported: ES256, EdDSA, RS256)"
        ))),
    }
}

/// Verify a registration ceremony (`navigator.credentials.create` result).
#[allow(clippy::too_many_arguments)]
pub fn verify_registration(
    attestation_object: &[u8],
    client_data_json: &[u8],
    expected_challenge_b64: &str,
    rp_id: &str,
    allowed_origins: &[String],
    require_user_verification: bool,
) -> Result<RegistrationOutcome> {
    check_client_data(
        client_data_json,
        "webauthn.create",
        expected_challenge_b64,
        allowed_origins,
    )?;
    let (attestation, _) = cbor_parse(attestation_object, 0)?;
    let fmt = attestation
        .get_text("fmt")
        .and_then(Cbor::as_text)
        .ok_or_else(|| validation("attestationObject missing fmt"))?
        .to_string();
    let auth_data_raw = attestation
        .get_text("authData")
        .and_then(Cbor::as_bytes)
        .ok_or_else(|| validation("attestationObject missing authData"))?
        .to_vec();
    let auth = parse_auth_data(&auth_data_raw, rp_id)?;
    let user_verified = auth.flags & 0x04 != 0;
    if require_user_verification && !user_verified {
        return Err(MailoxError::Unauthorized(
            "WebAuthn user verification required".into(),
        ));
    }
    let attested = auth
        .attested
        .ok_or_else(|| validation("registration authData has no attested credential"))?;

    match fmt.as_str() {
        "none" => {}
        "packed" => {
            let att_stmt = attestation
                .get_text("attStmt")
                .ok_or_else(|| validation("packed attestation missing attStmt"))?;
            if att_stmt.get_text("x5c").is_some() {
                return Err(validation(
                    "packed attestation with x5c certificate chain is not yet supported; \
                     register with attestation \"none\" (mailox default)",
                ));
            }
            let sig = att_stmt
                .get_text("sig")
                .and_then(Cbor::as_bytes)
                .ok_or_else(|| validation("packed attestation missing sig"))?;
            let mut signed = auth_data_raw.clone();
            signed.extend_from_slice(&Sha256::digest(client_data_json));
            if !verify_cose_signature(&attested.cose_key, &signed, sig)? {
                return Err(MailoxError::Unauthorized(
                    "packed attestation signature invalid".into(),
                ));
            }
        }
        other => {
            return Err(validation(format!(
                "unsupported attestation format '{other}' (supported: none, packed self)"
            )))
        }
    }

    Ok(RegistrationOutcome {
        credential_id_b64: b64url_encode(&attested.credential_id),
        cose_public_key_b64: b64url_encode(&attested.cose_key_raw),
        sign_count: auth.sign_count,
        user_verified,
    })
}

/// Verify an authentication ceremony (`navigator.credentials.get` result)
/// against the stored COSE public key.
#[allow(clippy::too_many_arguments)]
pub fn verify_assertion(
    stored_cose_public_key_b64: &str,
    authenticator_data: &[u8],
    client_data_json: &[u8],
    signature: &[u8],
    expected_challenge_b64: &str,
    rp_id: &str,
    allowed_origins: &[String],
    stored_sign_count: u32,
    require_user_verification: bool,
) -> Result<AssertionOutcome> {
    check_client_data(
        client_data_json,
        "webauthn.get",
        expected_challenge_b64,
        allowed_origins,
    )?;
    let auth = parse_auth_data(authenticator_data, rp_id)?;
    let user_verified = auth.flags & 0x04 != 0;
    if require_user_verification && !user_verified {
        return Err(MailoxError::Unauthorized(
            "WebAuthn user verification required".into(),
        ));
    }
    if auth.sign_count > 0 && stored_sign_count > 0 && auth.sign_count <= stored_sign_count {
        return Err(MailoxError::Unauthorized(
            "WebAuthn sign_count replay/clone detected".into(),
        ));
    }
    let cose_raw = b64url_decode(stored_cose_public_key_b64)?;
    let (cose_key, _) = cbor_parse(&cose_raw, 0)?;
    let mut signed = authenticator_data.to_vec();
    signed.extend_from_slice(&Sha256::digest(client_data_json));
    if !verify_cose_signature(&cose_key, &signed, signature)? {
        return Err(MailoxError::Unauthorized(
            "WebAuthn assertion signature invalid".into(),
        ));
    }
    Ok(AssertionOutcome {
        sign_count: auth.sign_count,
        user_verified,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer as _, SigningKey as EdSigningKey};
    use p256::elliptic_curve::Generate as _;

    // Tiny CBOR encoders for building authenticator payloads in tests.
    fn enc_head(major: u8, arg: u64) -> Vec<u8> {
        let mt = major << 5;
        if arg < 24 {
            vec![mt | arg as u8]
        } else if arg < 256 {
            vec![mt | 0x18, arg as u8]
        } else {
            let mut v = vec![mt | 0x19];
            v.extend_from_slice(&(arg as u16).to_be_bytes());
            v
        }
    }
    fn enc_int(v: i64) -> Vec<u8> {
        if v >= 0 {
            enc_head(0, v as u64)
        } else {
            enc_head(1, (-1 - v) as u64)
        }
    }
    fn enc_bytes(b: &[u8]) -> Vec<u8> {
        let mut v = enc_head(2, b.len() as u64);
        v.extend_from_slice(b);
        v
    }
    fn enc_text(t: &str) -> Vec<u8> {
        let mut v = enc_head(3, t.len() as u64);
        v.extend_from_slice(t.as_bytes());
        v
    }
    fn enc_map(entries: &[(Vec<u8>, Vec<u8>)]) -> Vec<u8> {
        let mut v = enc_head(5, entries.len() as u64);
        for (k, val) in entries {
            v.extend_from_slice(k);
            v.extend_from_slice(val);
        }
        v
    }

    fn client_data(ty: &str, challenge_b64: &str, origin: &str) -> Vec<u8> {
        format!(
            "{{\"type\":\"{ty}\",\"challenge\":\"{challenge_b64}\",\"origin\":\"{origin}\",\"crossOrigin\":false}}"
        )
        .into_bytes()
    }

    fn auth_data(
        rp: &str,
        flags: u8,
        sign_count: u32,
        attested: Option<(&[u8], &[u8])>,
    ) -> Vec<u8> {
        let mut v = Sha256::digest(rp.as_bytes()).to_vec();
        v.push(flags);
        v.extend_from_slice(&sign_count.to_be_bytes());
        if let Some((cred_id, cose)) = attested {
            v.extend_from_slice(&[0u8; 16]);
            v.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
            v.extend_from_slice(cred_id);
            v.extend_from_slice(cose);
        }
        v
    }

    #[test]
    fn eddsa_none_attestation_and_assertion_roundtrip() {
        let rp = "mail.example.com";
        let origin = "https://mail.example.com".to_string();
        let sk = EdSigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
        let cose = enc_map(&[
            (enc_int(1), enc_int(1)),  // kty OKP
            (enc_int(3), enc_int(-8)), // alg EdDSA
            (enc_int(-1), enc_int(6)), // crv Ed25519
            (enc_int(-2), enc_bytes(&sk.verifying_key().to_bytes())),
        ]);
        let cred_id = [7u8; 16];
        let challenge = b64url_encode(&[3u8; 32]);
        let cd = client_data("webauthn.create", &challenge, &origin);
        let ad = auth_data(rp, 0x41 | 0x04, 0, Some((&cred_id, &cose)));
        let att_obj = enc_map(&[
            (enc_text("fmt"), enc_text("none")),
            (enc_text("attStmt"), enc_map(&[])),
            (enc_text("authData"), enc_bytes(&ad)),
        ]);
        let reg = verify_registration(
            &att_obj,
            &cd,
            &challenge,
            rp,
            std::slice::from_ref(&origin),
            true,
        )
        .expect("registration verifies");
        assert_eq!(reg.credential_id_b64, b64url_encode(&cred_id));

        // Assertion signed the real WebAuthn way.
        let challenge2 = b64url_encode(&[9u8; 32]);
        let cd2 = client_data("webauthn.get", &challenge2, &origin);
        let ad2 = auth_data(rp, 0x01 | 0x04, 5, None);
        let mut signed = ad2.clone();
        signed.extend_from_slice(&Sha256::digest(&cd2));
        let sig = sk.sign(&signed);
        let out = verify_assertion(
            &reg.cose_public_key_b64,
            &ad2,
            &cd2,
            &sig.to_bytes(),
            &challenge2,
            rp,
            std::slice::from_ref(&origin),
            0,
            true,
        )
        .expect("assertion verifies");
        assert_eq!(out.sign_count, 5);

        // Wrong origin, wrong challenge, and replayed sign_count all fail.
        let cd_bad = client_data("webauthn.get", &challenge2, "https://evil.example");
        assert!(verify_assertion(
            &reg.cose_public_key_b64,
            &ad2,
            &cd_bad,
            &sig.to_bytes(),
            &challenge2,
            rp,
            std::slice::from_ref(&origin),
            0,
            true,
        )
        .is_err());
        assert!(verify_assertion(
            &reg.cose_public_key_b64,
            &ad2,
            &cd2,
            &sig.to_bytes(),
            &b64url_encode(&[1u8; 32]),
            rp,
            std::slice::from_ref(&origin),
            0,
            true,
        )
        .is_err());
        assert!(verify_assertion(
            &reg.cose_public_key_b64,
            &ad2,
            &cd2,
            &sig.to_bytes(),
            &challenge2,
            rp,
            std::slice::from_ref(&origin),
            5,
            true,
        )
        .is_err());
    }

    #[test]
    fn es256_packed_self_attestation_and_assertion_roundtrip() {
        let rp = "mail.example.com";
        let origin = "https://mail.example.com".to_string();
        let sk = p256::ecdsa::SigningKey::generate();
        let point = sk.verifying_key().to_sec1_point(false);
        let cose = enc_map(&[
            (enc_int(1), enc_int(2)),  // kty EC2
            (enc_int(3), enc_int(-7)), // alg ES256
            (enc_int(-1), enc_int(1)), // crv P-256
            (enc_int(-2), enc_bytes(point.x().expect("x"))),
            (enc_int(-3), enc_bytes(point.y().expect("y"))),
        ]);
        let cred_id = [8u8; 20];
        let challenge = b64url_encode(&[4u8; 32]);
        let cd = client_data("webauthn.create", &challenge, &origin);
        let ad = auth_data(rp, 0x41 | 0x04, 1, Some((&cred_id, &cose)));
        let mut signed = ad.clone();
        signed.extend_from_slice(&Sha256::digest(&cd));
        let sig: p256::ecdsa::Signature =
            <p256::ecdsa::SigningKey as p256::ecdsa::signature::Signer<_>>::sign(&sk, &signed);
        let att_obj = enc_map(&[
            (enc_text("fmt"), enc_text("packed")),
            (
                enc_text("attStmt"),
                enc_map(&[
                    (enc_text("alg"), enc_int(-7)),
                    (enc_text("sig"), enc_bytes(sig.to_der().as_bytes())),
                ]),
            ),
            (enc_text("authData"), enc_bytes(&ad)),
        ]);
        let reg = verify_registration(
            &att_obj,
            &cd,
            &challenge,
            rp,
            std::slice::from_ref(&origin),
            false,
        )
        .expect("packed self attestation verifies");

        let challenge2 = b64url_encode(&[5u8; 32]);
        let cd2 = client_data("webauthn.get", &challenge2, &origin);
        let ad2 = auth_data(rp, 0x01, 2, None);
        let mut signed2 = ad2.clone();
        signed2.extend_from_slice(&Sha256::digest(&cd2));
        let sig2: p256::ecdsa::Signature = sk.sign(&signed2);
        let out = verify_assertion(
            &reg.cose_public_key_b64,
            &ad2,
            &cd2,
            sig2.to_der().as_bytes(),
            &challenge2,
            rp,
            std::slice::from_ref(&origin),
            reg.sign_count,
            false,
        )
        .expect("ES256 assertion verifies");
        assert_eq!(out.sign_count, 2);
    }
}
