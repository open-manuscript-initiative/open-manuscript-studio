// Compile and execute the production storage implementation, without a WebView
// or mocked filesystem. The child-process tests forcibly terminate the writer.
#[path = "../../src-tauri/src/native_existing_write.rs"]
pub mod implementation;
