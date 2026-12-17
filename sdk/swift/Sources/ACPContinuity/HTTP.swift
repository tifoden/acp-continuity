import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Foundation's mimeType strips parameters and can hide comma-joined duplicates.
func validContentType(_ value: String?, expected: String) -> Bool {
    guard let value, value.utf8.allSatisfy({ $0 < 128 }) else { return false }
    let pattern = #"[ \t]*"# + NSRegularExpression.escapedPattern(for: expected)
        + #"(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*"#
    return matches(value.lowercased(), pattern)
}

/// Per-exchange ephemeral session. Delegate state is confined to its serial callback queue.
private final class Exchange: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    let mime: String
    let done: CheckedContinuation<Data, Error>
    private var bytes = Data()
    private var expected: Int64 = -1
    private var validResponse = false

    init(_ mime: String, _ done: CheckedContinuation<Data, Error>) {
        self.mime = mime
        self.done = done
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              validContentType(http.value(forHTTPHeaderField: "Content-Type"), expected: mime),
              http.expectedContentLength <= JSON.limit,
              http.value(forHTTPHeaderField: "Content-Encoding") == nil else {
            completionHandler(.cancel)
            return
        }
        expected = http.expectedContentLength
        validResponse = true
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard validResponse && data.count <= JSON.limit - bytes.count else {
            validResponse = false
            dataTask.cancel()
            return
        }
        bytes.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate() }
        guard error == nil && validResponse && (expected < 0 || expected == bytes.count) else {
            done.resume(throwing: ACPError.invalid)
            return
        }
        done.resume(returning: bytes)
    }
}

extension Peer {
    func request(_ body: Data? = nil, timeout: TimeInterval) async throws -> JSONObject {
        let mime = body == nil ? "application/json" : "application/a2a+json"
        let path = body == nil ? "/.well-known/agent-card.json" : "/acp/message:send"
        guard let url = URL(string: origin + path) else { throw ACPError.invalid }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.setValue(mime, forHTTPHeaderField: "Accept")
        req.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if let body {
            req.httpMethod = "POST"
            req.httpBody = body
            req.setValue(mime, forHTTPHeaderField: "Content-Type")
            req.setValue("1.0", forHTTPHeaderField: "A2A-Version")
            req.setValue(extensionURI, forHTTPHeaderField: "A2A-Extensions")
            req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = timeout
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let raw = try await withCheckedThrowingContinuation { (done: CheckedContinuation<Data, Error>) in
            let session = URLSession(configuration: config, delegate: Exchange(mime, done), delegateQueue: nil)
            session.dataTask(with: req).resume()
        }
        guard let object = try JSON.parse(raw).fields else { throw ACPError.invalid }
        return object
    }
}
