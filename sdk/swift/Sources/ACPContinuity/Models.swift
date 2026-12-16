import Foundation

public struct Receipt: Sendable, Equatable {
    public let provider, offerId, messageId: String
}

public enum ACPError: Error, Sendable, Equatable {
    case invalid, noRoute, approvalRequired, expired, replay, capacity
    /// The accept may have taken effect. Reconcile externally before any new operation.
    case uncertain(Receipt)
}

func require(_ valid: Bool) throws {
    if !valid { throw ACPError.invalid }
}

func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: #"\A(?:"# + pattern + #")\z"#, options: .regularExpression) != nil
}

func validSkill(_ id: String) -> Bool {
    id.utf8.count <= 128 && matches(id, #"[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+\.v[1-9][0-9]*"#)
}

func keyList(_ keys: [String]) throws {
    try require(keys.count <= 32 && Set(keys).count == keys.count)
    try require(keys.allSatisfy { matches($0, "[A-Za-z][A-Za-z0-9_.-]{0,63}") })
}

public struct Peer: Sendable, CustomStringConvertible, CustomDebugStringConvertible {
    public let origin: String
    let token: String
    let skills, contextKeys: Set<String>

    /// Empty lists grant nothing. Grant only the skills and fields this provider needs.
    public init(origin: String, token: String, skills: [String], contextKeys: [String] = []) throws {
        try require(matches(token, "[A-Za-z0-9._~+/-]{16,4096}={0,2}") && token.utf8.count <= 4096)
        try require(skills.allSatisfy(validSkill))
        try keyList(contextKeys)
        self.origin = origin
        self.token = token
        self.skills = Set(skills)
        self.contextKeys = Set(contextKeys)
    }

    func validate(loopback: Bool) throws {
        let pattern = #"https?://(?:[a-z0-9.-]+|\[::1\])(?::[1-9][0-9]{0,4})?"#
        guard origin.utf8.count <= 300, matches(origin, pattern), let url = URL(string: origin),
              url.absoluteString == origin, let host = url.host else { throw ACPError.invalid }
        if host != "::1" && host != "[::1]" {
            let labels = host.split(separator: ".", omittingEmptySubsequences: false)
            for label in labels {
                try require(matches(String(label), "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"))
            }
            if host.allSatisfy({ $0.isNumber || $0 == "." }) {
                try require(labels.count == 4 && labels.allSatisfy { part in
                    guard let number = UInt8(part) else { return false }
                    return String(number) == part
                })
            }
        }
        let tls = url.scheme == "https"
        try require(tls || (loopback && ["127.0.0.1", "::1", "[::1]"].contains(host)))
        if let port = url.port { try require(port <= 65535 && port != (tls ? 443 : 80)) }
    }
    public var description: String { "Peer(" + origin + ")" }
    public var debugDescription: String { description }
}

public enum Effect: String, Sendable { case read, write }

public struct Policy: Sendable {
    public let locale: String
    public let effect: Effect
    public let maxPriceMicros, maxRetentionSeconds, maxEtaMs: Int
    public let allowedContext: [String]

    public init(locale: String = "en", effect: Effect = .read, maxPriceMicros: Int = 0,
                maxRetentionSeconds: Int = 0, maxEtaMs: Int = 30_000, allowedContext: [String] = []) {
        self.locale = locale
        self.effect = effect
        self.maxPriceMicros = maxPriceMicros
        self.maxRetentionSeconds = maxRetentionSeconds
        self.maxEtaMs = maxEtaMs
        self.allowedContext = allowedContext
    }

    func proposal(for skill: String) throws -> JSONObject {
        try keyList(allowedContext)
        try require(validSkill(skill) && matches(locale, "[a-z]{2,3}(-[A-Z]{2})?"))
        for n in [maxPriceMicros, maxRetentionSeconds, maxEtaMs] {
            try require((0...2_147_483_647).contains(n))
        }
        return ["op":"propose", "skill":.string(skill), "locale":.string(locale),
                "effect":.string(effect.rawValue), "maxPriceMicros":.number(Double(maxPriceMicros)),
                "maxRetentionSeconds":.number(Double(maxRetentionSeconds)),
                "maxEtaMs":.number(Double(maxEtaMs))]
    }
}

public struct Review: Sendable {
    public let provider: String
    public let offer, input, context: JSONObject
}
public struct Delegation: Sendable {
    public let receipt: Receipt
    public let offer, output: JSONObject
}
