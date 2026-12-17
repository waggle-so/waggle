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
        closedAt: String? = nil, newer: String? = nil, dismissedAt: String? = nil, updatedAt: String = "2026-12-17T10:00:00Z"
    ) -> Case {
        Case(
            id: id, taskId: "t1", kind: .question, title: "Title \(id)", need: "N", why: "W",
            recommendation: "a", recommendationWhy: "RW",
            options: [Option(id: "a", label: "Postgres"), Option(id: "b", label: "SQLite")],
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

    @Test func openNewerNeedsATarget() {
        #expect(ClosedCaseDisplay.canOpenNewer(make(reason: .overtaken, newer: "c2")))
        #expect(!ClosedCaseDisplay.canOpenNewer(make(reason: .overtaken)))
    }

    @Test func copyHasNoEmDash() {
        let words = [
            ClosedCaseDisplay.decidedTitle, ClosedCaseDisplay.nextLabel, ClosedCaseDisplay.firstOptionsTitle,
            ClosedCaseDisplay.notUsed, ClosedCaseDisplay.gotIt, ClosedCaseDisplay.notWhatISaid,
            ClosedCaseDisplay.notePlaceholder, ClosedCaseDisplay.overtakenLine, ClosedCaseDisplay.openNewerAsk,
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
