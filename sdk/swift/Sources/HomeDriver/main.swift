// Adapter for the isolated home conformance harness. Never accept real credentials via this driver.
import Foundation
import ACPContinuity

func unwrap<T>(_ value: T?) throws -> T {
    guard let value else { throw ACPError.invalid }
    return value
}

func strings(_ value: JSON?) throws -> [String] {
    try unwrap(value?.items).map { try unwrap($0.text) }
}

actor Reviews {
    var entries: [JSON] = []
    func record(_ review: Review) {
        entries.append(.object(["provider":.string(review.provider), "input":.object(review.input),
                                "offer":.object(review.offer), "context":.object(review.context)]))
    }
}

func run(_ request: JSONObject) async throws -> JSON {
    guard request["version"] == "0.1" else { throw ACPError.invalid }
    let peers = try unwrap(request["peers"]?.items).map { item -> Peer in
        let p = try unwrap(item.fields)
        return try Peer(origin: unwrap(p["origin"]?.text), token: unwrap(p["token"]?.text),
                        skills: strings(p["skills"]), contextKeys: strings(p["contextKeys"]))
    }
    let p = try unwrap(request["policy"]?.fields)
    let effect = try unwrap(Effect(rawValue: unwrap(p["effect"]?.text)))
    let policy = try Policy(locale: unwrap(p["locale"]?.text), effect: effect,
                            maxPriceMicros: unwrap(p["maxPriceMicros"]?.integer),
                            maxRetentionSeconds: unwrap(p["maxRetentionSeconds"]?.integer),
                            maxEtaMs: unwrap(p["maxEtaMs"]?.integer), allowedContext: strings(p["allowedContext"]))
    let router = try Router(peers: peers, allowLoopback: true, timeout: 2)
    let reviews = Reviews()
    let mode = try unwrap(request["approval"]?.text)
    var approve: (@Sendable (Review) async -> Bool)?
    if mode != "omit" {
        approve = { review in
            await reviews.record(review)
            return mode == "allow"
        }
    }
    var response = JSONObject()
    func receipt(_ r: Receipt) {
        response["provider"] = .string(r.provider)
        response["messageId"] = .string(r.messageId)
        response["offerId"] = .string(r.offerId)
    }
    do {
        let result = try await router.delegate(skill: unwrap(request["skill"]?.text),
            input: unwrap(request["input"]?.fields), memory: unwrap(request["memory"]?.fields),
            policy: policy, approve: approve)
        response["status"] = "ok"
        response["output"] = .object(result.output)
        receipt(result.receipt)
    } catch ACPError.noRoute {
        response["status"] = "no-route"
    } catch ACPError.approvalRequired {
        response["status"] = "approval-required"
    } catch ACPError.uncertain(let r) {
        response["status"] = "uncertain"
        receipt(r)
    }
    response["reviews"] = .array(await reviews.entries)
    return .object(response)
}

do {
    let raw = FileHandle.standardInput.readDataToEndOfFile()
    let response = try await run(unwrap(JSON.parse(raw).fields))
    FileHandle.standardOutput.write(try response.encoded())
} catch {
    exit(1)
}
