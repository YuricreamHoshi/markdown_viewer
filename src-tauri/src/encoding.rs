use encoding_rs::GBK;

pub fn decode_markdown(bytes: &[u8]) -> (String, &'static str) {
    let payload = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    };

    if let Ok(text) = std::str::from_utf8(payload) {
        return (text.to_string(), "utf-8");
    }

    let (text, _, _) = GBK.decode(payload);
    (text.into_owned(), "gbk")
}
