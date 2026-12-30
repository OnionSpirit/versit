//! A small JSON header followed by unescaped UTF-8 keeps large patches out of
//! the JSON response serializer. The command still performs all authorization
//! and snapshot checks before constructing this response.
use serde::Serialize;
use tauri::ipc::Response;
use versit_git_cli::{GitError, Patch};

#[derive(Serialize)]
struct Header<'a> {
    message: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fingerprint: Option<&'a str>,
}

fn encode(patch: Patch, fingerprint: Option<&str>) -> Result<Vec<u8>, GitError> {
    let header = serde_json::to_vec(&Header {
        message: patch.message.as_deref(),
        fingerprint,
    })
    .map_err(|_| GitError {
        code: "patchTransport",
        message: "The diff response could not be encoded.",
    })?;
    let length = u32::try_from(header.len()).map_err(|_| GitError {
        code: "patchTransport",
        message: "The diff response metadata is too large.",
    })?;
    let mut bytes = Vec::with_capacity(8 + header.len() + patch.patch.len());
    bytes.extend_from_slice(b"VPT1");
    bytes.extend_from_slice(&length.to_le_bytes());
    bytes.extend_from_slice(&header);
    bytes.extend_from_slice(patch.patch.as_bytes());
    Ok(bytes)
}

pub(crate) fn response(patch: Patch, fingerprint: Option<&str>) -> Result<Response, GitError> {
    encode(patch, fingerprint).map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_tauri_raw_response_instead_of_json_serialization() {
        use tauri::ipc::{InvokeResponseBody, IpcResponse};
        let result = response(
            Patch {
                patch: "one\ntwo".into(),
                message: None,
            },
            None,
        )
        .unwrap()
        .body()
        .unwrap();
        let InvokeResponseBody::Raw(bytes) = result else {
            panic!("A patch must use Tauri's raw response channel");
        };
        assert_eq!(&bytes[..4], b"VPT1");
        assert!(bytes.ends_with(b"one\ntwo"));
    }

    #[test]
    fn preserves_unicode_metadata_and_exact_patch_bytes() {
        let source = "@@ -1 +1 @@\r\n-\told \\\"\n+🦀 новое\0\n";
        let bytes = encode(
            Patch {
                patch: source.into(),
                message: Some("noted 🦀".into()),
            },
            Some("normal-fingerprint"),
        )
        .unwrap();
        assert_eq!(&bytes[..4], b"VPT1");
        let length = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&bytes[8..8 + length]).unwrap();
        assert_eq!(meta["message"], "noted 🦀");
        assert_eq!(meta["fingerprint"], "normal-fingerprint");
        assert_eq!(&bytes[8 + length..], source.as_bytes());
    }

    #[test]
    fn null_message_and_absent_fingerprint_keep_the_existing_shape() {
        let bytes = encode(
            Patch {
                patch: String::new(),
                message: None,
            },
            None,
        )
        .unwrap();
        assert_eq!(&bytes[8..], br#"{"message":null}"#);
    }

    #[test]
    fn avoids_json_expansion_of_large_source_patches() {
        let patch = Patch {
            patch: "\t\"path\\to\\file\"\r\n".repeat(60_000),
            message: None,
        };
        let source_length = patch.patch.len();
        let json_length = serde_json::to_vec(&patch).unwrap().len();
        let bytes = encode(patch, None).unwrap();
        assert_eq!(bytes.len(), source_length + 24);
        eprintln!(
            "Patch payload: raw={} JSON={} bytes",
            bytes.len(),
            json_length
        );
        assert!(bytes.len() * 100 < json_length * 80);
    }
}
