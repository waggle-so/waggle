import Foundation
import AppKit
import SwiftUI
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

/// Evidence only: `KNOCK_RENDER_DIR=<folder> KNOCK_HOME=<test home> swift test --filter OneProjectPerRepoRenderTests` draws
/// the Working list and the project page from a running test daemon. Without KNOCK_RENDER_DIR each test does nothing.
@MainActor
@Suite(.serialized)
struct OneProjectPerRepoRenderTests {
    private var folder: URL? {
        ProcessInfo.processInfo.environment["KNOCK_RENDER_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    private func draw<V: View>(_ name: String, _ view: V, width: CGFloat, height: CGFloat, folder: URL) throws {
        FontRegistration.registerBundledFonts()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let host = NSHostingView(rootView: view.frame(width: width, height: height))
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        for _ in 0..<30 {
            host.layoutSubtreeIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        try #require(rep.representation(using: .png, properties: [:])).write(to: folder.appendingPathComponent("\(name).png"))
        window.orderOut(nil)
    }

    @Test func workingListAndProjectPage() async throws {
        guard let folder else { return }
        let client = KnockClient(socketPath: KnockClient.defaultSocketPath())
        await client.start()
        try await Task.sleep(nanoseconds: 1_500_000_000)
        let sessions = try await client.sessionsList()
        let all = try await client.casesList()
        let waiting = all.filter { $0.status == .waitingOnAgent }
        let now = Date()
        let overview = HomeCards.build(allCases: all, activeCases: all, sessions: sessions, now: now)
        let rows = SidebarSections.workingRows(overview, held: waiting, now: now)
        let list = VStack(spacing: 0) {
            SidebarFoldHeader(label: "Working", count: rows.count, isOpen: true) {}
            ForEach(rows) { row in
                SidebarItemRow(dot: Theme.Colors.ds, pulses: false, title: row.name, meta: row.meta, isSelected: false) {}
            }
        }
        .background(Theme.Colors.win)
        try draw("working-list-three-sessions", list, width: 360, height: 40 + CGFloat(rows.count) * 56, folder: folder)
        let project = try #require(all.first?.project)
        // The model loads first: the offscreen window never runs the view's own `.task`.
        let model = ProjectPageModel(project: project, client: client)
        await model.load()
        let page = ProjectPageView(model: model, now: now, onBack: {}, onOpenCase: { _ in })
        try draw("project-page-two-worktrees", page, width: 1100, height: 560, folder: folder)
        print("WAG-437 render: \(rows.count) rows, project \(project)")
    }
}
