import Foundation
import Testing
@testable import Knock

/// Chat decides, Waggle follows: the new case fields decode as optional, and the closed-case view models.
struct ClosedCaseTests {
    private static func json(extra: String = "") -> Data {
        Data("""
        {"id":"c1","task_id":"t1","kind":"question","title":"Which database?","need":"N","why":"W",
         "recommendation":"a","recommendation_why":"RW","options":[{"id":"a","label":"Postgres"},{"id":"b","label":"SQLite"}],
         "status":"resolved","has_artifact":false,"created_at":"2026-12-17T10:00:00Z","updated_at":"2026-12-17T10:47:00Z"\(extra)}
        """.utf8)
    }

    private func make(
        id: String = "c1", reason: ClosedReason? = nil, said: String? = nil, next: String? = nil,
        closedAt: String? = nil, newer: String? = nil, dismissedAt: String? = nil, updatedAt: String = "2026-12-17T10:00:00Z",
        options: [Option] = [Option(id: "a", label: "Postgres"), Option(id: "b", label: "SQLite")]
    ) -> Case {
        Case(
            id: id, taskId: "t1", kind: .question, title: "Title \(id)", need: "N", why: "W",
            recommendation: "a", recommendationWhy: "RW",
            options: options,
            status: .resolved, hasArtifact: false, dismissedAt: dismissedAt,
            createdAt: "2026-12-17T09:00:00Z", updatedAt: updatedAt,
            closedReason: reason, chatSaid: said, chatNext: next, chatClosedAt: closedAt, overtakenByCaseId: newer)
    }

    // MARK: Nouns

    @Test func caseWithoutTheNewFieldsDecodesWithNils() throws {
        let item = try JSONDecoder().decode(Case.self, from: Self.json())
        #expect(item.closedReason == nil)
        #expect(item.chatSaid == nil && item.chatNext == nil)
        #expect(item.chatClosedAt == nil && item.chatReopenedAt == nil)
        #expect(item.overtakenByCaseId == nil)
    }

    @Test func decidedInChatFieldsDecode() throws {
        let item = try JSONDecoder().decode(Case.self, from: Self.json(extra: """
        ,"closed_reason":"decided_in_chat","chat_said":"Use Postgres.","chat_next":"I set it up.",
         "chat_closed_at":"2026-12-17T10:47:00Z","chat_reopened_at":"2026-12-17T11:00:00Z"
        """))
        #expect(item.closedReason == .decidedInChat)
        #expect(item.chatSaid == "Use Postgres.")
        #expect(item.chatNext == "I set it up.")
        #expect(item.chatClosedAt == "2026-12-17T10:47:00Z")
        #expect(item.chatReopenedAt == "2026-12-17T11:00:00Z")
    }

    @Test func overtakenFieldsDecode() throws {
        let item = try JSONDecoder().decode(Case.self, from: Self.json(extra: """
        ,"closed_reason":"overtaken","overtaken_by_case_id":"c2"
        """))
        #expect(item.closedReason == .overtaken)
        #expect(item.overtakenByCaseId == "c2")
    }

    @Test func anUnknownClosedReasonDecodesAsNil() throws {
        let item = try JSONDecoder().decode(Case.self, from: Self.json(extra: ",\"closed_reason\":\"from_the_future\""))
        #expect(item.closedReason == nil)
    }

    @Test func explicitNullsDecodeAsNil() throws {
        let item = try JSONDecoder().decode(Case.self, from: Self.json(extra: """
        ,"closed_reason":null,"chat_said":null,"chat_next":null,"chat_closed_at":null,"chat_reopened_at":null,"overtaken_by_case_id":null
        """))
        #expect(item.closedReason == nil && item.chatSaid == nil && item.overtakenByCaseId == nil)
    }

    // MARK: Display

    @Test func pillsAndGreying() {
        #expect(ClosedCaseDisplay.pill(for: make(reason: .decidedInChat))?.text == "Decided in chat")
        #expect(ClosedCaseDisplay.pill(for: make(reason: .overtaken))?.text == "Overtaken")
        #expect(ClosedCaseDisplay.pill(for: make()) == nil)
        #expect(ClosedCaseDisplay.isGreyed(make(reason: .overtaken)))
        #expect(!ClosedCaseDisplay.isGreyed(make(reason: .decidedInChat)))
    }

    @Test func quoteAndNext() {
        #expect(ClosedCaseDisplay.quote("Use Postgres.") == "\u{201C}Use Postgres.\u{201D}")
        #expect(ClosedCaseDisplay.quote("  ") == nil)
        #expect(ClosedCaseDisplay.quote(nil) == nil)
        #expect(ClosedCaseDisplay.next(for: make(reason: .decidedInChat, next: "I set it up.")) == "I set it up.")
        #expect(ClosedCaseDisplay.next(for: make(reason: .decidedInChat, next: nil)) == nil)
        #expect(ClosedCaseDisplay.next(for: make(reason: .decidedInChat, next: "  ")) == nil)
    }

    @Test func timeLabelUsesTheGivenZone() {
        let item = make(reason: .decidedInChat, closedAt: "2026-12-17T10:47:00Z")
        #expect(ClosedCaseDisplay.timeLabel(for: item, timeZone: TimeZone(identifier: "UTC")!) == "10:47")
        #expect(ClosedCaseDisplay.timeLabel(for: item, timeZone: TimeZone(identifier: "Asia/Tokyo")!) == "19:47")
        #expect(ClosedCaseDisplay.timeLabel(for: make(reason: .decidedInChat)) == nil)
    }

    @Test func noteIsTrimmedAndOptional() {
        #expect(ClosedCaseDisplay.note(from: "  I meant B.  ") == "I meant B.")
        #expect(ClosedCaseDisplay.note(from: "   ") == nil)
        #expect(ClosedCaseDisplay.noteLines == 1...4)
    }

    @Test func firstOptionsStayReadable() {
        #expect(ClosedCaseDisplay.firstOptionTitles(for: make(reason: .decidedInChat)) == ["Postgres", "SQLite"])
    }

    @Test func optionRowsUseTheTitleThenTheText() {
        #expect(ClosedCaseDisplay.optionRow(Option(id: "a", label: "Use Postgres for all data")).title == "Use Postgres for all data")
        #expect(ClosedCaseDisplay.optionRow(Option(id: "a", label: "Use Postgres for all data")).detail == nil)
        let titled = ClosedCaseDisplay.optionRow(Option(id: "a", label: "Use Postgres for all data", title: "Postgres"))
        #expect(titled.title == "Postgres" && titled.detail == "Use Postgres for all data")
    }

    @Test func firstOptionsBlockShowsOnlyWithOptions() {
        #expect(ClosedCaseDisplay.showsFirstOptions(make(reason: .decidedInChat)))
        #expect(ClosedCaseDisplay.showsFirstOptions(make(reason: .overtaken)))
        #expect(!ClosedCaseDisplay.showsFirstOptions(make(reason: .decidedInChat, options: [])))
    }

    @Test func newerAskBoxShowsOnlyWithTheNewerCase() {
        #expect(ClosedCaseDisplay.showsNewerBox(make(id: "c2")))
        #expect(!ClosedCaseDisplay.showsNewerBox(nil))
    }

    @Test func decidedHeaderNamesTheAgentAndTheTime() {
        let utc = TimeZone(identifier: "UTC")!
        let item = make(reason: .decidedInChat, closedAt: "2026-12-17T10:47:00Z")
        #expect(ClosedCaseDisplay.decidedHeader(for: item, timeZone: utc) == "Decided in the chat · \(item.runtimeLabel) · 10:47")
        let noTime = make(reason: .decidedInChat)
        #expect(ClosedCaseDisplay.decidedHeader(for: noTime, timeZone: utc) == "Decided in the chat · \(noTime.runtimeLabel)")
    }

    @Test func overtakenWordsHandleAnUnknownTime() {
        let utc = TimeZone(identifier: "UTC")!
        let at = KnockDateFormat.date(from: "2026-12-17T10:48:00Z")
        #expect(ClosedCaseDisplay.overtakenBody(newerAskedAt: at, timeZone: utc)
            == "The agent asked again at 10:48, so this ask no longer needs you. Nothing was picked here.")
        #expect(ClosedCaseDisplay.overtakenBody(newerAskedAt: nil, timeZone: utc)
            == "The agent asked again, so this ask no longer needs you. Nothing was picked here.")
        #expect(ClosedCaseDisplay.newerKicker(newerAskedAt: at, timeZone: utc) == "NEWER ASK · 10:48")
        #expect(ClosedCaseDisplay.newerKicker(newerAskedAt: nil, timeZone: utc) == "NEWER ASK")
    }

    @Test func nextLinesSplitAndDropEmptyOnes() {
        let item = make(reason: .decidedInChat, next: "Set it up.\n\n  Run the tests. \n")
        #expect(ClosedCaseDisplay.nextLines(for: item) == ["Set it up.", "Run the tests."])
        #expect(ClosedCaseDisplay.nextLines(for: make(reason: .decidedInChat)).isEmpty)
    }

    @Test func pageHeaderSaysDecidedOrClosedAndHasNoWaiting() {
        let now = KnockDateFormat.date(from: "2026-12-17T12:00:00Z")!
        let decided = ClosedCaseDisplay.headerMeta(for: make(reason: .decidedInChat, closedAt: "2026-12-17T10:47:00Z"), now: now, timeZone: TimeZone(identifier: "UTC")!)
        #expect(decided.hasSuffix("· decided 10:47"))
        let closed = ClosedCaseDisplay.headerMeta(for: make(reason: .overtaken, updatedAt: "2026-12-17T10:48:00Z"), now: now, timeZone: TimeZone(identifier: "UTC")!)
        #expect(closed.hasSuffix("· closed 10:48"))
        #expect(TopBarMeta(decided).waiting == nil)
    }

    @Test func openNewerNeedsATarget() {
        #expect(ClosedCaseDisplay.canOpenNewer(make(reason: .overtaken, newer: "c2")))
        #expect(!ClosedCaseDisplay.canOpenNewer(make(reason: .overtaken)))
    }

    @Test func copyHasNoEmDash() {
        let words = [
            ClosedCaseDisplay.decidedTitle, ClosedCaseDisplay.nextLabel, ClosedCaseDisplay.firstOptionsTitle,
            ClosedCaseDisplay.notUsed, ClosedCaseDisplay.gotIt, ClosedCaseDisplay.notWhatISaid,
            ClosedCaseDisplay.notePlaceholder, ClosedCaseDisplay.overtakenLine, ClosedCaseDisplay.openNewerAsk,
            ClosedCaseDisplay.decidedHeader(for: make(reason: .decidedInChat, closedAt: "2026-12-17T10:47:00Z")),
            ClosedCaseDisplay.overtakenBody(newerAskedAt: Date()), ClosedCaseDisplay.overtakenBody(newerAskedAt: nil),
            ClosedCaseDisplay.newerKicker(newerAskedAt: Date()), ClosedCaseDisplay.decidedPill, ClosedCaseDisplay.overtakenPill,
            ClosedCaseDisplay.send,
        ]
        for word in words { #expect(!word.contains("\u{2014}")) }
    }

    // MARK: The sidebar

    @Test func closedCasesListAsAnsweredNewestFirst() {
        let older = make(id: "old", reason: .decidedInChat, said: "x", closedAt: "2026-12-17T10:00:00Z")
        let newer = make(id: "new", reason: .overtaken, newer: "n", updatedAt: "2026-12-17T11:00:00Z")
        let dismissed = make(id: "gone", reason: .decidedInChat, closedAt: "2026-12-17T12:00:00Z", dismissedAt: "2026-12-17T12:01:00Z")
        let now = KnockDateFormat.date(from: "2026-12-17T12:30:00Z")!
        let split = AnswerGrouping.split(waiting: [], allCases: [], closed: [older, newer, dismissed], now: now)
        #expect(split.answered.map(\.id) == ["new", "old"])
        #expect(split.waiting.isEmpty)
    }

    @MainActor @Test func modelKeepsClosedCasesOutOfNeedsYou() {
        let client = KnockClient(socketPath: makeTempSocketPath(), backoffSchedule: [0.02])
        let model = AppModel(client: client, environment: ["KNOCK_HOME": NSTemporaryDirectory() + "knock-closed-\(UUID().uuidString)"])
        model.applyClosed([make(id: "a", reason: .decidedInChat, closedAt: "2026-12-17T10:00:00Z"),
                           make(id: "b", dismissedAt: "2026-12-17T10:00:00Z")])
        #expect(model.closedCases.map(\.id) == ["a"])
        #expect(model.needsYouCases.isEmpty)
        #expect(model.answeredCases.map(\.id) == ["a"])
    }
}
