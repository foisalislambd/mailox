use crate::core::MailoxError;
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

/// Wrapper converting `MailoxError` into structured JSON HTTP responses.
#[derive(Debug)]
pub struct ApiError(pub MailoxError);

impl From<MailoxError> for ApiError {
    fn from(value: MailoxError) -> Self {
        Self(value)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            MailoxError::Validation(_) | MailoxError::Config(_) => StatusCode::BAD_REQUEST,
            MailoxError::NotFound(_) => StatusCode::NOT_FOUND,
            MailoxError::Conflict(_) => StatusCode::CONFLICT,
            MailoxError::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            MailoxError::Forbidden(_) => StatusCode::FORBIDDEN,
            MailoxError::RateLimited(_) => StatusCode::TOO_MANY_REQUESTS,
            MailoxError::Database(_)
            | MailoxError::Cache(_)
            | MailoxError::Tls(_)
            | MailoxError::Engine { .. }
            | MailoxError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        let body = Json(json!({
            "error": self.0.to_string(),
            "status": status.as_u16(),
        }));
        (status, body).into_response()
    }
}

pub type ApiResult<T> = std::result::Result<T, ApiError>;
