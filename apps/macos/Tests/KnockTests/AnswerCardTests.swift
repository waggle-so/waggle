import AppKit
import SwiftUI
import Testing
@testable import Knock

/// WAG-431 task 8: the answer card, its alert, the Needs you dedupe and the one-time "answer seen" call.
@MainActor
@Suite(.serialized)
struct AnswerCardTests {
    private static func makeCase(
        id: String = "c1", status: CaseStatus = .waitingOnAgent, answerUnread: Bool = false,
        doneAt: String? = nil, workingNote: String? = nil, updateMessage: String? = "Done"
    ) -> Case {
        Case(
            id: id, taskId: "t1", kind: .question, title: "Which sync?", need: "N", why: "W",
            recommendation: "a", recommendationWhy: "RW", options: [Option(id: "a", label: "One")],
            status: status, hasArtifact: false, latestReplyId: "r1", latestReplyAt: "2026-12-16T09:00:00.000Z",
            updateCount: 1, latestUpdateAt: "2026-12-16T10:00:00.000Z", latestUpdateMessage: updateMessage,
            doneAt: doneAt, workingNote: workingNote,
            createdAt: "2026-12-16T08:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", answerUnread: answerUnread)
    }

    private static func reply(_ id: String, _ note: String) -> Reply {
        Reply(
            id: id, caseId: "c1", idempotencyKey: "k-\(id)", message: note, comments: [], captures: [],
            state: .delivered, createdAt: "2026-12-16T09:00:00.000Z", asksQuestion: true)
    }

    private static func detail(
        _ item: Case = makeCase(), replies: [Reply], messages: [Message]
    ) -> CaseDetail {
        CaseDetail(
            case: item, task: KnockTask(id: "t1", name: "Sync", project: "waggle"),
            messages: messages, revisions: [], comments: [], replies: replies)
    }

    @Test func latestAnswerIsFoundInADoneNote() {
        let d = Self.detail(
            Self.makeCase(status: .waitingOnAgent, doneAt: "2026-12-16T10:00:00.000Z"),
            replies: [Self.reply("r1", "Why?")],
            messages: [Message(id: "m1", caseId: "c1", role: .agent, text: "Done", createdAt: "2026-12-16T10:00:00.000Z",
                               answer: "Because.", answersReplyId: "r1")])
        let a = AnswerCardModel.latest(in: d)
        #expect(a?.answer == "Because.")
        #expect(a?.question == "Why?")
    }

    @Test func theNewestAnswerWinsAndAMissingReplyLeavesNoQuestion() {
        let d = Self.detail(replies: [Self.reply("r1", "Why?")], messages: [
            Message(id: "m1", caseId: "c1", role: .agent, text: "a", createdAt: "2026-12-16T10:00:00.000Z", answer: "Old.", answersReplyId: "r1"),
            Message(id: "m2", caseId: "c1", role: .agent, text: "b", createdAt: "2026-12-16T11:00:00.000Z", answer: "New.", answersReplyId: "gone"),
            Message(id: "m3", caseId: "c1", role: .agent, text: "c", createdAt: "2026-12-16T12:00:00.000Z"),
        ])
        let a = AnswerCardModel.latest(in: d)
        #expect(a?.answer == "New.")
        #expect(a?.question == nil)
        #expect(AnswerCardModel.latest(in: Self.detail(replies: [], messages: [])) == nil)
    }

    @Test func notificationSaysAnswer() {
        let c = Self.makeCase(answerUnread: true)
        let content = NotificationBuilder.updateContent(for: c, answer: "Because the sync needs the PC on.\nSecond line.")
        #expect(content?.body == "Answer: Because the sync needs the PC on.")
    }

    @Test func anAnswerAlertsEvenWhenWorkingOrDone() {
        for c in [Self.makeCase(answerUnread: true, workingNote: "Looking"),
                  Self.makeCase(status: .waitingOnAgent, answerUnread: true, doneAt: "2026-12-16T10:00:00.000Z")] {
            #expect(NotificationBuilder.updateContent(for: c, answer: "Yes.")?.body == "Answer: Yes.")
        }
        // Read answers and plain waiting updates still say nothing.
        #expect(NotificationBuilder.updateContent(for: Self.makeCase(answerUnread: false), answer: "Yes.") == nil)
        let before = Self.makeCase(answerUnread: false)
        #expect(AppModel.isNewUpdate(Self.makeCase(answerUnread: true), before: [before]))
    }

    @Test func aWaitingCaseWithAnUnreadAnswerShowsOnceAndNeedsYouWins() {
        let model = AppModel(
            client: KnockClient(socketPath: "/tmp/knock-nonexistent-\(UUID().uuidString).sock"),
            environment: isolatedKnockEnvironment(), bundleIdentifier: TestCopyEnvironment.releaseBundleIdentifier)
        let both = Self.makeCase(id: "c1", answerUnread: true)
        let only = Self.makeCase(id: "c2")
        model.applyLists(needsYouRaw: [both], waitingRaw: [both, only])
        #expect(model.needsYouCases.map(\.id) == ["c1"])
        #expect(model.waitingOnAgentCases.map(\.id) == ["c2"])
    }

    @Test func openingAnUnreadAnswerMarksItSeenOnce() {
        let model = AppModel(
            client: KnockClient(socketPath: "/tmp/knock-nonexistent-\(UUID().uuidString).sock"),
            environment: isolatedKnockEnvironment(), bundleIdentifier: TestCopyEnvironment.releaseBundleIdentifier)
        #expect(model.requestAnswerSeen(for: Self.makeCase(answerUnread: false)) == false)
        let unread = Self.makeCase(answerUnread: true)
        #expect(model.requestAnswerSeen(for: unread))
        #expect(model.requestAnswerSeen(for: unread) == false)
    }

    private func attendedModel(attended: Bool) -> AppModel {
        let model = AppModel(
            client: KnockClient(socketPath: "/tmp/knock-nonexistent-\(UUID().uuidString).sock"),
            environment: isolatedKnockEnvironment(), bundleIdentifier: TestCopyEnvironment.releaseBundleIdentifier)
        model.isAttended = { attended }
        return model
    }

    @Test func anAnswerOnTheSelectedCaseIsMarkedSeenOnceWhileAttended() {
        let model = attendedModel(attended: true)
        model.applyLists(needsYouRaw: [Self.makeCase(id: "c1", answerUnread: true)], waitingRaw: [])
        model.selectForTesting("c1")
        #expect(model.markSelectedAnswerSeenIfAttended())
        #expect(model.markSelectedAnswerSeenIfAttended() == false)
    }

    @Test func anAnswerOnAnotherCaseIsNotMarkedSeen() {
        let model = attendedModel(attended: true)
        model.applyLists(
            needsYouRaw: [Self.makeCase(id: "c1", answerUnread: true), Self.makeCase(id: "c2")], waitingRaw: [])
        model.selectForTesting("c2")
        #expect(model.markSelectedAnswerSeenIfAttended() == false)
    }

    @Test func anAnswerIsNotMarkedSeenWhileTheAppIsInactive() {
        let model = attendedModel(attended: false)
        model.applyLists(needsYouRaw: [Self.makeCase(id: "c1", answerUnread: true)], waitingRaw: [])
        model.selectForTesting("c1")
        #expect(model.markSelectedAnswerSeenIfAttended() == false)
    }

    // MARK: Render evidence

    private var folder: URL? {
        ProcessInfo.processInfo.environment["KNOCK_RENDER_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    @Test func renderAnswerCard() throws {
        guard let folder else { return }
        FontRegistration.registerBundledFonts()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let item = Self.makeCase(
            status: .waitingOnAgent, answerUnread: true, doneAt: "2026-12-16T10:00:00.000Z", updateMessage: "Done: sync is fixed.")
        let d = Self.detail(
            item, replies: [Self.reply("r1", "Why does the sync stop when my laptop sleeps, and can we make it keep going in the background?")],
            messages: [Message(
                id: "m1", caseId: "c1", role: .agent, text: "Done: sync is fixed.", createdAt: "2026-12-16T10:00:00.000Z",
                answer: "Because the sync runs **inside the app**. When the Mac sleeps, the app stops.\n\n- Plugged in: it keeps going.\n- On battery: it pauses and picks up on wake.",
                answersReplyId: "r1")])
        let model = AppModel(
            client: KnockClient(socketPath: "/tmp/knock-nonexistent-\(UUID().uuidString).sock"),
            environment: isolatedKnockEnvironment(), bundleIdentifier: TestCopyEnvironment.releaseBundleIdentifier)
        model.setConnectionStateForTests(.connected)
        let (width, height): (CGFloat, CGFloat) = (420, 900)
        let view = CasePaneDetailView(model: model, detail: d)
            .frame(width: width, height: height)
            .background(Theme.Colors.win)
            .environment(\.colorScheme, .light)
        let host = NSHostingView(rootView: view)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        for _ in 0..<6 {
            host.layoutSubtreeIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let png = try #require(rep.representation(using: .png, properties: [:]))
        try png.write(to: folder.appendingPathComponent("t8-answer-card-light.png"))
        window.orderOut(nil)
    }
}
