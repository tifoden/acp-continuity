import Foundation

public typealias JSONObject = [String: JSON]

/// JSON values have copy-on-write containers. Access untrusted output with typed projections.
public enum JSON: Equatable, Sendable, Encodable, ExpressibleByStringLiteral {
    case null, bool(Bool), number(Double), string(String), array([JSON]), object(JSONObject)

    public init(stringLiteral value: String) { self = .string(value) }
    public var text: String? { if case .string(let v) = self { return v }; return nil }
    public var fields: JSONObject? { if case .object(let v) = self { return v }; return nil }
    public var items: [JSON]? { if case .array(let v) = self { return v }; return nil }
    public var integer: Int? { if case .number(let v) = self { return Int(exactly: v) }; return nil }

    public func encode(to encoder: Encoder) throws {
        var target = encoder.singleValueContainer()
        switch self {
        case .null: try target.encodeNil()
        case .bool(let flag): try target.encode(flag)
        case .number(let value): try target.encode(value)
        case .string(let text): try target.encode(text)
        case .object(let obj): try target.encode(obj)
        case .array(let array): try target.encode(array)
        }
    }

    static let limit = 1_048_576
    private static let maxNumber = 9_007_199_254_740_991.0

    private func validate(depth: Int) throws {
        try require(depth <= 64)
        switch self {
        case .number(let value): try require(value.isFinite && abs(value) <= Self.maxNumber)
        case .array(let list):
            for item in list { try item.validate(depth: depth + 1) }
        case .object(let dict):
            for item in dict.values { try item.validate(depth: depth + 1) }
        default: break
        }
    }

    public func encoded() throws -> Data {
        try validate(depth: 0)
        let bytes = try JSONEncoder().encode(self)
        try require(bytes.count <= Self.limit)
        return bytes
    }

    /// Parse a bounded UTF-8 JSON value. Standard dictionary decoders discard duplicate keys.
    public static func parse(_ data: Data) throws -> JSON {
        try require(data.count <= limit && String(data: data, encoding: .utf8) != nil)
        var reader = Reader(bytes: [UInt8](data))
        let value = try reader.value(depth: 0)
        reader.space()
        try require(reader.i == reader.bytes.count)
        return value
    }

    private struct Reader {
        let bytes: [UInt8]
        var i = 0
        var next: UInt8 { i < bytes.count ? bytes[i] : 0 }

        mutating func take(_ byte: UInt8) -> Bool {
            if next != byte { return false }
            i += 1
            return true
        }

        mutating func space() {
            while next == 32 || next == 9 || next == 10 || next == 13 { i += 1 }
        }

        mutating func string() throws -> String {
            let start = i
            try require(take(34))
            while next != 34 {
                try require(next >= 32)
                if take(92) { try require(next >= 32) }
                i += 1
            }
            i += 1
            // Decode one scalar token, including surrogate pairs and JSON escapes.
            guard let text = try? JSONDecoder().decode(String.self, from: Data(bytes[start..<i])) else {
                throw ACPError.invalid
            }
            return text
        }

        mutating func value(depth: Int) throws -> JSON {
            try require(depth <= 64)
            space()
            if take(123) {
                var fields = JSONObject()
                space()
                if take(125) { return .object(fields) }
                repeat {
                    space()
                    let key = try string()
                    space()
                    try require(fields[key] == nil && take(58))
                    fields[key] = try value(depth: depth + 1)
                    space()
                } while take(44)
                try require(take(125))
                return .object(fields)
            }
            if take(91) {
                var list = [JSON]()
                space()
                if take(93) { return .array(list) }
                repeat {
                    list.append(try value(depth: depth + 1))
                    space()
                } while take(44)
                try require(take(93))
                return .array(list)
            }
            if next == 34 { return .string(try string()) }
            let start = i
            while next != 0 && ![9, 10, 13, 32, 44, 93, 125].contains(next) { i += 1 }
            let token = String(decoding: bytes[start..<i], as: UTF8.self)
            switch token {
            case "true": return .bool(true)
            case "false": return .bool(false)
            case "null": return .null
            default:
                guard matches(token, #"-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?"#),
                      let n = Double(token), n.isFinite, abs(n) <= JSON.maxNumber else {
                    throw ACPError.invalid
                }
                return .number(n)
            }
        }
    }
}
