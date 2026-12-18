import Foundation
import Testing
@testable import Knock

/// WAG-437: one project per repo. The daemon sends a repo as the location of its main checkout. The Working
/// list has one row for each working session.
@MainActor
struct OneProjectPerRepoTests {
    private let now = KnockDateFormat.date(from: "2026-10-07T12:00:00Z")!
    private let repo = "/Users/me/code/omea-group"

    private func session(
        _ id: String, task: String, project: String? = nil, title: String? = nil, action: String = "Editing the import screen"
    ) -> SessionInfo {
        SessionInfo(
            id: id, taskId: task, runtime: .claude, taskName: "task-\(id)", project: project ?? repo, branch: nil,
            cwd: "/Users/me/wt/\(id)", state: .live, connectedAt: "2026-10-07T09:00:00Z", lastSeenAt: "2026-10-07T11:59:00Z",
            context: SessionContext(lastAction: action, lastActionAt: "2026-10-07T11:59:00Z", growing: true),
            sessionTitle: title)
    }

    private func ask(_ id: String, task: String, project: String? = nil, status: CaseStatus = .waitingOnAgent, title: String = "Which card?") -> Case {
        Case(
            id: id, taskId: task, kind: .question, title: title, need: "N", why: "W", recommendation: "R",
            recommendationWhy: "RW", options: [], status: status, hasArtifact: false, project: project ?? repo,
            createdAt: "2026-10-07T10:00:00Z", updatedAt: "2026-10-07T10:00:00Z")
    }

    @Test func twoSessionsOfOneRepoGiveTwoRowsWithTheirOwnTitleLineAndTarget() {
        let a = ask("a1", task: "t1", status: .resolved, title: "Layout?")
        let b = ask("b1", task: "t2", status: .resolved, title: "Colour?")
        let overview = HomeCards.build(
            allCases: [a, b], activeCases: [],
            sessions: [session("s1", task: "t1", title: "Import screen"), session("s2", task: "t2", title: "Pricing page", action: "Running tests")],
            now: now)
        let rows = SidebarSections.workingRows(overview)
        #expect(rows.count == 2)
        #expect(Set(rows.map(\.name)) == ["Import screen", "Pricing page"])
        let import1 = rows.first { $0.name == "Import screen" }
        #expect(import1?.meta.hasPrefix("Omea group · ") == true)
        #expect(import1?.meta.contains("Editing the import screen") == true)
        #expect(rows.first { $0.name == "Pricing page" }?.meta.contains("Running tests") == true)
        #expect(Set(rows.compactMap(\.openCaseId)) == ["a1", "b1"])
        #expect(SidebarSections.sectionTitle("Working", count: rows.count) == "WORKING · 2")
    }

    @Test func workingOnYourAnswerGoesOnlyToTheSessionThatAsked() {
        let held = ask("h1", task: "t1", title: "Which grid?")
        let overview = HomeCards.build(
            allCases: [held], activeCases: [held],
            sessions: [session("s1", task: "t1", title: "Import screen"), session("s2", task: "t2", title: "Pricing page")], now: now)
        let rows = SidebarSections.workingRows(overview, held: [held])
        #expect(rows.count == 2)
        #expect(rows.first { $0.name == "Import screen" }?.meta.contains("Working on your answer: Which grid?") == true)
        #expect(rows.first { $0.name == "Import screen" }?.openCaseId == "h1")
        #expect(rows.first { $0.name == "Pricing page" }?.meta.contains("Working on your answer") == false)
    }

    @Test func aSessionThatNeedsYouIsNotInWorkingButItsSiblingIs() {
        let needs = ask("n1", task: "t1", status: .needsYou)
        let overview = HomeCards.build(
            allCases: [needs], activeCases: [needs],
            sessions: [session("s1", task: "t1"), session("s2", task: "t2", title: "Pricing page")], now: now)
        #expect(SidebarSections.workingRows(overview).map(\.name) == ["Pricing page"])
    }

    @Test func twoReposWithOneFolderNameAreTwoProjects() {
        let one = ask("a", task: "t1", project: "/home/a/app", status: .resolved)
        let two = ask("b", task: "t2", project: "/home/b/app", status: .resolved)
        let overview = HomeCards.build(allCases: [one, two], activeCases: [], sessions: [], now: now)
        #expect(overview.cards.count == 2)
        #expect(Set(overview.cards.map(\.project)) == ["/home/a/app", "/home/b/app"])
        #expect(ProjectName.key(project: "/home/a/app") != ProjectName.key(project: "/home/b/app"))
    }

    @Test func worktreesOfOneRepoShareOneCardAndTheNameIsTheFolderName() {
        let a = ask("a", task: "t1", status: .resolved)
        let b = ask("b", task: "t2", status: .resolved)
        let overview = HomeCards.build(allCases: [a, b], activeCases: [], sessions: [], now: now)
        #expect(overview.cards.count == 1)
        #expect(overview.cards.first?.name == "Omea group")
    }

    @Test func anAskFromBeforeTheMoveKeepsItsFolderNameAsProject() {
        #expect(ProjectName.key(project: "Omea-Group") == "omea group")
        #expect(ProjectName.key(project: repo) == repo)
        #expect(ProjectName.key(project: "Pricing page") == "pricing page")
    }

    @Test func theFirstJobTagGoesToTheSessionThatTookTheJob() {
        let job = AgentOnIt(
            projectName: "Omea group", since: now.addingTimeInterval(-600), agent: "Claude Code", summary: AgentOnIt.defaultSummary)
        let overview = HomeCards.build(
            allCases: [], activeCases: [], sessions: [session("s1", task: "t1", title: "Import screen")], now: now)
        let rows = SidebarSections.workingRows(overview, firstJob: job, now: now)
        #expect(rows.count == 1)
        #expect(rows[0].isFirstJob)
    }
}
