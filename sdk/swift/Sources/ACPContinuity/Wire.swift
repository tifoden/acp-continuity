import Foundation

public let extensionURI = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"

func uuid(_ text: String) -> Bool {
    matches(text, "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
}

func discoverSkills(_ card: JSONObject, peer: Peer) throws -> [String] {
    guard let interfaces = card["supportedInterfaces"]?.items, interfaces.contains(where: {
        $0.fields?["url"] == .string(peer.origin + "/acp") && $0.fields?["protocolBinding"] == "HTTP+JSON"
            && $0.fields?["protocolVersion"] == "1.0"
    }), let extensions = card["capabilities"]?.fields?["extensions"]?.items,
       let skills = card["skills"]?.items, !skills.isEmpty else { throw ACPError.invalid }
    var found = false
    for item in extensions {
        guard let ext = item.fields, let uri = ext["uri"]?.text else { throw ACPError.invalid }
        if uri == extensionURI {
            try require(!found && ext["required"] == .bool(true) &&
                        ext["params"]?.fields?["version"] == "0.1")
            found = true
        } else {
            try require(ext["required"] == nil || ext["required"] == .bool(false))
        }
    }
    let ids = skills.compactMap { $0.fields?["id"]?.text }
    try require(found && ids.count == skills.count && Set(ids).count == ids.count)
    return ids.filter(peer.skills.contains)
}

struct Message: Sendable {
    let id: String
    let bytes: Data

    init(_ data: JSONObject) throws {
        let mid = UUID().uuidString.lowercased()
        let part: JSONObject = ["mediaType":"application/json", "data":.object(data)]
        let message: JSONObject = ["messageId":.string(mid), "role":"ROLE_USER",
            "extensions":.array([.string(extensionURI)]), "parts":.array([.object(part)])]
        id = mid
        bytes = try JSON.object(["message":.object(message)]).encoded()
    }

    func send(to peer: Peer, timeout: TimeInterval) async throws -> JSONObject {
        let body = try await peer.request(bytes, timeout: timeout)
        guard body["task"] == nil, let msg = body["message"]?.fields,
              let mid = msg["messageId"]?.text, uuid(mid), mid != id, msg["role"] == "ROLE_AGENT",
              msg["extensions"] == .array([.string(extensionURI)]),
              let parts = msg["parts"]?.items, parts.count == 1, let part = parts[0].fields,
              part["mediaType"] == "application/json", part["text"] == nil, part["url"] == nil,
              part["raw"] == nil, let data = part["data"]?.fields, data["inReplyTo"] == .string(id)
        else { throw ACPError.invalid }
        return data
    }
}

struct Candidate: Sendable {
    let peer: Peer
    let offer: JSONObject
    let id: String
    let keys: [String]
    let expiry, price: Int
    let rank: [Int]

    var fresh: Bool {
        let now = Int(Date().timeIntervalSince1970)
        return now < expiry && expiry <= now + 120
    }

    init(peer: Peer, index: Int, offer: JSONObject, proposal: JSONObject, permitted: Set<String>) throws {
        let fields: Set<String> = ["op","inReplyTo","offerId","skill","locale","effect","priceMicros",
                                   "retentionSeconds","etaMs","requiredContext","expiresAt"]
        guard Set(offer.keys) == fields, offer["op"] == "offer",
              let id = offer["offerId"]?.text, uuid(id), let expiry = offer["expiresAt"]?.integer,
              let requested = offer["requiredContext"]?.items else { throw ACPError.invalid }
        for field in ["skill", "locale", "effect"] { try require(offer[field] == proposal[field]) }
        func amount(_ name: String, _ maxName: String) throws -> Int {
            guard let amount = offer[name]?.integer, let maximum = proposal[maxName]?.integer,
                  amount >= 0 && amount <= maximum else { throw ACPError.invalid }
            return amount
        }
        let keys = requested.compactMap { $0.text }
        try keyList(keys)
        try require(keys.count == requested.count && keys.allSatisfy {
            permitted.contains($0) && peer.contextKeys.contains($0)
        })
        let price = try amount("priceMicros","maxPriceMicros")
        let retention = try amount("retentionSeconds","maxRetentionSeconds")
        let eta = try amount("etaMs","maxEtaMs")
        self.peer = peer
        self.offer = offer
        self.id = id
        self.expiry = expiry
        self.keys = keys
        self.price = price
        rank = [keys.count, price, retention, eta, index]
        try require(fresh)
    }

    func validate(_ data: JSONObject) throws -> JSONObject {
        guard Set(data.keys) == ["op","inReplyTo","offerId","skill","priceMicros","output"],
              data["op"] == "result", data["offerId"] == .string(id), data["skill"] == offer["skill"],
              data["priceMicros"]?.integer == price, let result = data["output"]?.fields else {
            throw ACPError.invalid
        }
        return result
    }
}
