//! PostgreSQL schema, migrations, and repository abstractions for Mailox.

pub mod memory;
pub mod postgres;
pub mod repository;

pub use memory::InMemoryRepository;
pub use postgres::PgRepository;
pub use repository::MailoxRepository;
