use super::{Entry, Result};
use std::path::Path;
pub(super) async fn authorize(_: &Path, _: &mut [Entry]) -> Result<()> {
    Ok(())
}
pub(super) struct Edit;
pub(super) async fn prepare(_: &Path, _: &[Entry], _: usize) -> Result<Edit> {
    Err(crate::platform::unsupported())
}
impl Edit {
    pub(super) async fn finish(self, _: &Path, _: &str) -> Result<super::Outcome> {
        Err(crate::platform::unsupported())
    }
}
