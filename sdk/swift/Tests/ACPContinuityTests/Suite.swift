import Foundation
import XCTest
@testable import ACPContinuity

final class Suite: XCTestCase {
    let skill = "org.example.lookup.v1"
    func peer(_ origin: String = "https://agent.example") throws -> Peer {
        try Peer(origin: origin, token: "temporary-test-credential", skills: [skill], contextKeys: ["district"])
    }

    func testResponseContentType() {
        for mime in ["application/json", "application/a2a+json"] {
            for value in [mime, mime + ";charset=utf-8",
                          " \t" + mime.uppercased() + " ; Charset\t= \"UTF-8\" "] {
                XCTAssertTrue(validContentType(value, expected: mime), value)
            }
            XCTAssertFalse(validContentType(nil, expected: mime))
            for value in ["", "text/plain", mime + ", " + mime, mime + ";",
                          mime + "; charset=iso-8859-1", mime + "; charset=UTF-8; charset=UTF-8",
                          mime + "; charset=\"utf-8", mime + "; profile=x", mime + "; charset=utf-8; x=y",
                          mime + "; charſet=UTF-8", mime + "\n"] {
                XCTAssertFalse(validContentType(value, expected: mime), value)
            }
        }
    }

    func testRoundTrip() throws {
        let value = JSON.object(["α": "公园 · 🌳", "more": .array([.null,.bool(true),.number(0.5)])])
        XCTAssertEqual(try JSON.parse(value.encoded()), value)
        XCTAssertEqual(try JSON.parse(Data("2.0".utf8)).integer, 2)
        XCTAssertNil(JSON.bool(true).integer)
        XCTAssertNil(JSON.number(0.5).integer)
    }

    func testMalformedJSON() {
        for raw in [#"{"k":null,"\u006b":1}"#, #""\ud800""#, #"{"a":1,}"#, "1x","01",".1","NaN",
                    "1e400","9007199254740992","{}{}", "[1,]", String(repeating: "[",count: 66)
                        + String(repeating: "]",count: 66)] {
            XCTAssertThrowsError(try JSON.parse(Data(raw.utf8)), raw)
        }
        XCTAssertThrowsError(try JSON.parse(Data([34,255,34])))
        XCTAssertThrowsError(try JSON.number(.infinity).encoded())
        XCTAssertThrowsError(try JSON.string(String(repeating:"a",count: JSON.limit)).encoded())
    }

    func testPinnedOrigins() throws {
        for bad in ["http://127.0.0.1", "https://user@host.test", "https://host.test/",
                    "https://host.test?x", "https://host.test#x", "https://host.test:443",
                    "https://127.1", "https://x.test:0", "https://host.test:65536"] {
            XCTAssertThrowsError(try Router(peers: [peer(bad)]), bad)
        }
        XCTAssertThrowsError(try Router(peers:[peer("http://localhost:3333")], allowLoopback:true))
        XCTAssertNoThrow(try Router(peers:[peer("http://[::1]:9000")], allowLoopback:true))
        XCTAssertNoThrow(try Router(peers:[peer("https://xn--domain.example")]))
        XCTAssertThrowsError(try Router(peers:[peer(), peer("https://two.example")]))
        XCTAssertFalse(String(describing: try peer()).contains("credential"))
    }

    func testPolicy() throws {
        XCTAssertThrowsError(try Policy(maxPriceMicros:-1).proposal(for: skill))
        XCTAssertThrowsError(try Policy(allowedContext:["foo","foo"]).proposal(for: skill))
        XCTAssertThrowsError(try Policy().proposal(for: "unversioned"))
        let proposal = try Policy(allowedContext:["district"]).proposal(for: skill)
        XCTAssertNil(proposal["allowedContext"])
        XCTAssertEqual(proposal["effect"], "read")
        XCTAssertEqual(proposal["maxPriceMicros"], .number(0))
    }

    func testOfferChecks() throws {
        let proposal = try Policy(allowedContext:["district"]).proposal(for: skill)
        let offer: JSONObject = [
            "op":"offer", "inReplyTo":.string(UUID().uuidString.lowercased()),
            "offerId":.string(UUID().uuidString.lowercased()), "skill":.string(skill), "locale":"en",
            "effect":"read", "priceMicros":.number(0), "retentionSeconds":.number(0), "etaMs":.number(100),
            "requiredContext":.array(["district"]), "expiresAt":.number(floor(Date().timeIntervalSince1970)+60)
        ]
        func candidate(_ data: JSONObject) throws -> Candidate {
            try Candidate(peer:peer(),index:0,offer:data,proposal:proposal,permitted:["district","phone"])
        }
        XCTAssertEqual(try candidate(offer).rank, [1,0,0,100,0])
        let changes: JSONObject = [
            "requiredContext":.array(["phone"]), "priceMicros":.bool(false), "etaMs":.number(-1),
            "retentionSeconds":.number(1), "effect":"write", "expiresAt":.number(1), "extra":.null
        ]
        for (key,value) in changes {
            var modified = offer
            modified[key] = value
            XCTAssertThrowsError(try candidate(modified),key)
        }
    }

    func testMissingWriteApproval() async throws {
        let home = try Router(peers:[peer()])
        do {
            _ = try await home.delegate(skill:skill,input:[:],policy:Policy(effect:.write))
            XCTFail("Write proceeded without approval")
        } catch ACPError.approvalRequired {}
    }
}
