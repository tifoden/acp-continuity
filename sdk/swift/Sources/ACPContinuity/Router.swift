import Foundation

/// Reuse one router per home account. Each call performs fresh discovery and negotiation.
public actor Router {
    private let peers: [Peer]
    private let timeout: TimeInterval
    private var spent = [String: ContinuousClock.Instant]()

    public init(peers: [Peer], allowLoopback: Bool = false, timeout: TimeInterval = 30) throws {
        try require((1...64).contains(peers.count) && timeout > 0 && timeout <= 120)
        try require(Set(peers.map { $0.origin }).count == peers.count)
        try require(Set(peers.map { $0.token }).count == peers.count)
        for peer in peers { try peer.validate(loopback: allowLoopback) }
        self.peers = peers
        self.timeout = timeout
    }

    /// Fetch public cards only, keeping results in configured order.
    public func discover() async -> [(origin: String, skills: [String])] {
        let peers = self.peers, timeout = self.timeout
        return await withTaskGroup(of: (Int, [String]).self) { group in
            for (index, peer) in peers.enumerated() {
                group.addTask {
                    let ids = try? await discoverSkills(peer.request(timeout: timeout), peer: peer)
                    return (index, ids ?? [])
                }
            }
            var result = peers.map { ($0.origin, [String]()) }
            for await (index, ids) in group { result[index].1 = ids }
            return result
        }
    }

    public func delegate(skill: String, input: JSONObject, memory: JSONObject = [:],
                         policy: Policy = Policy(),
                         approve: (@Sendable (Review) async -> Bool)? = nil) async throws -> Delegation {
        let proposal = try policy.proposal(for: skill)
        if policy.effect == .write && approve == nil { throw ACPError.approvalRequired }
        _ = try JSON.object(input).encoded()
        let allowed = Set(policy.allowedContext).intersection(memory.keys)
        let peers = self.peers, timeout = self.timeout
        let offers = await withTaskGroup(of: Candidate?.self) { group in
            for (index, peer) in peers.enumerated() where peer.skills.contains(skill) {
                group.addTask {
                    do {
                        let card = try await peer.request(timeout: timeout)
                        guard try discoverSkills(card, peer: peer).contains(skill) else { return nil }
                        let quote = try await Message(proposal).send(to: peer, timeout: timeout)
                        return try Candidate(peer: peer, index: index, offer: quote,
                                             proposal: proposal, permitted: allowed)
                    } catch { return nil }
                }
            }
            var result = [Candidate]()
            for await item in group { if let item { result.append(item) } }
            return result
        }
        guard let best = offers.filter({ $0.fresh }).min(by: { $0.rank.lexicographicallyPrecedes($1.rank) })
        else { throw ACPError.noRoute }

        let context = memory.filter { best.keys.contains($0.key) }
        let accept = try Message(["op":"accept", "offerId":.string(best.id),
                                  "input":.object(input), "context":.object(context)])
        let receipt = Receipt(provider: best.peer.origin, offerId: best.id, messageId: accept.id)
        if let approve {
            let review = Review(provider: receipt.provider, offer: best.offer, input: input, context: context)
            guard await approve(review) else { throw ACPError.approvalRequired }
        }
        try Task.checkCancellation()
        guard best.fresh else { throw ACPError.expired }
        let key = best.peer.origin + "/" + best.id
        let now = ContinuousClock.now
        spent = spent.filter { $0.value > now }
        guard spent[key] == nil else { throw ACPError.replay }
        guard spent.count < 4096 else { throw ACPError.capacity }
        spent[key] = now.advanced(by: .seconds(120))
        // Never attempt an alternate provider once the acceptance might have reached this one.
        do {
            let reply = try await accept.send(to: best.peer, timeout: timeout)
            return Delegation(receipt: receipt, offer: best.offer, output: try best.validate(reply))
        } catch {
            throw ACPError.uncertain(receipt)
        }
    }
}
