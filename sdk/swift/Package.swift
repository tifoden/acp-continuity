// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ACPContinuity",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [
        .library(name: "ACPContinuity", targets: ["ACPContinuity"]),
        .executable(name: "acp-home-driver", targets: ["HomeDriver"])
    ],
    targets: [
        .target(name: "ACPContinuity"),
        .executableTarget(name: "HomeDriver", dependencies: ["ACPContinuity"]),
        .testTarget(name: "ACPContinuityTests", dependencies: ["ACPContinuity"])
    ]
)
