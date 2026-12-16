import AppKit
import SwiftUI
import Testing

@testable import Knock

/// Evidence only: `KNOCK_RENDER_DIR=<folder> swift test --filter YourQuestionsRenderTests` draws the list at 900 and 1400
/// wide. Without the variable each test does nothing.
@MainActor
@Suite(.serialized)
struct YourQuestionsRenderTests {
    private var folder: URL? {
        ProcessInfo.processInfo.environment["KNOCK_RENDER_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    private static let now = KnockDateFormat.date(from: "2026-12-16T12:00:00.000Z") ?? Date()

    private static func q(_ id: String, _ note: String, _ title: String, _ asked: String, answer: String? = nil, at: String? = nil)
        -> ReplyQuestion
    {
        ReplyQuestion(caseId: "c-\(id)", caseTitle: title, replyId: id, note: note, askedAt: asked, answer: answer, answeredAt: at)
    }

    private static let questions = [
        q("1", "Why Tuesday and Friday, and not Monday?", "Launch video cadence", "2026-12-16T11:40:00.000Z"),
        q("2", "Does the **relay** keep the case after a delete?", "Sharing cleanup", "2026-12-16T09:10:00.000Z"),
        q(
            "3", "Can the daemon start by itself after a reboot?", "Service on demand", "2026-12-15T16:00:00.000Z",
            answer: "No. It starts when the app or the shim finds the socket closed.\nIt stops after 10 idle minutes.",
            at: "2026-12-15T16:05:00.000Z"),
        q(
            "4", "Which stage word replaces Questions in the sidebar?", "Plan stages", "2026-12-12T08:00:00.000Z",
            answer: "Your questions. The word Questions is a plan stage.", at: "2026-12-12T08:20:00.000Z"),
    ]

    private func render(_ name: String, _ list: [ReplyQuestion], width: CGFloat) throws {
        guard let folder else { return }
        FontRegistration.registerBundledFonts()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let height: CGFloat = 640
        let view = YourQuestionsView(questions: list, now: Self.now, onBack: {}, onOpenCase: { _ in })
            .frame(width: width, height: height)
        let host = NSHostingView(rootView: view)
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        for _ in 0..<4 {
            host.layoutSubtreeIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let png = try #require(rep.representation(using: .png, properties: [:]))
        try png.write(to: folder.appendingPathComponent("\(name)-\(Int(width)).png"))
        window.orderOut(nil)
    }

    @Test func listWithQuestions() throws {
        for width in [900, 1400] as [CGFloat] { try render("t9-your-questions", Self.questions, width: width) }
    }

    @Test func emptyList() throws {
        for width in [900, 1400] as [CGFloat] { try render("t9-your-questions-empty", [], width: width) }
    }
}
