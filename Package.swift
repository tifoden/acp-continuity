// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ACPContinuity",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [.library(name: "ACPContinuity", targets: ["ACPContinuity"])],
    targets: [.target(name: "ACPContinuity", path: "sdk/swift/Sources/ACPContinuity")]
)
