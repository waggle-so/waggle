import Foundation

// The project page (WAG-260): the decision log, the taste themes and the repo-record switch.
// docs/protocol-mvp.md "Project page". The daemon is the only writer.

struct ProjectDecision: Decodable, Equatable, Sendable, Identifiable {
    let caseId: String
    /// WAG-436: the decision inside an ask with several decisions, `nil` for an ask with one.
    let itemId: String?
    /// The title of the ask, with `itemId` only.
    let askTitle: String?
    let question: String
    let decidedAt: String
    let pick: String
    let why: String
    let optionCount: Int
    let artifactKind: String?
    /// WAG-436: does the decision stand? The daemon decides; an older daemon sends none, and that shows as Stands.
    let standing: StandingState
    /// Replaced only: the current decision.
    let replacedBy: DecisionRef?
    /// The decisions before this one in its chain, newest first. The first is the one it replaced.
    let earlier: [DecisionRef]
    /// Unique for each decision: an ask with several decisions gives one row for each.
    var id: String { itemId.map { "\(caseId)#\($0)" } ?? caseId }

    private enum CodingKeys: String, CodingKey {
        case caseId = "case_id", itemId = "item_id", askTitle = "ask_title", question, decidedAt = "decided_at", pick, why
        case optionCount = "option_count", artifactKind = "artifact_kind"
        case standing, replacedBy = "replaced_by", earlier
    }

    init(
        caseId: String, itemId: String? = nil, askTitle: String? = nil, question: String, decidedAt: String, pick: String, why: String, optionCount: Int,
        artifactKind: String?, standing: StandingState = .stands, replacedBy: DecisionRef? = nil, earlier: [DecisionRef] = []
    ) {
        self.caseId = caseId
        self.itemId = itemId
        self.askTitle = askTitle
        self.question = question
        self.decidedAt = decidedAt
        self.pick = pick
        self.why = why
        self.optionCount = optionCount
        self.artifactKind = artifactKind
        self.standing = standing
        self.replacedBy = replacedBy
        self.earlier = earlier
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        caseId = try c.decode(String.self, forKey: .caseId)
        itemId = try c.decodeIfPresent(String.self, forKey: .itemId)
        askTitle = try c.decodeIfPresent(String.self, forKey: .askTitle)
        question = try c.decode(String.self, forKey: .question)
        decidedAt = try c.decode(String.self, forKey: .decidedAt)
        pick = try c.decode(String.self, forKey: .pick)
        why = try c.decode(String.self, forKey: .why)
        optionCount = try c.decode(Int.self, forKey: .optionCount)
        artifactKind = try c.decodeIfPresent(String.self, forKey: .artifactKind)
        standing = try c.decodeIfPresent(StandingState.self, forKey: .standing) ?? .stands
        replacedBy = try c.decodeIfPresent(DecisionRef.self, forKey: .replacedBy)
        earlier = try c.decodeIfPresent([DecisionRef].self, forKey: .earlier) ?? []
    }
}

struct ProjectDecisionsResult: Decodable, Equatable, Sendable {
    let items: [ProjectDecision]
    let total: Int
}

struct ProjectTheme: Decodable, Equatable, Sendable, Identifiable {
    let id: String
    let text: String
    let evidenceCount: Int
    let quotes: [String]
    var enabled: Bool

    private enum CodingKeys: String, CodingKey {
        case id, text, evidenceCount = "evidence_count", quotes, enabled
    }
}

struct ProjectInfo: Decodable, Equatable, Sendable {
    let project: String
    let decisions: Int
    let comments: Int
    let lastDecisionAt: String?
    let repoRecords: Bool
    let themes: [ProjectTheme]

    private enum CodingKeys: String, CodingKey {
        case project, decisions, comments, lastDecisionAt = "last_decision_at", repoRecords = "repo_records", themes
    }
}

struct ProjectDecisionsParams: Encodable, Sendable {
    let project: String
    let limit: Int
    let offset: Int
}

struct ProjectGetParams: Encodable, Sendable {
    let project: String
}

struct ProjectThemeToggleParams: Encodable, Sendable {
    let id: String
    let enabled: Bool
}

struct ProjectRepoRecordsParams: Encodable, Sendable {
    let project: String
    let enabled: Bool
}

struct ProjectRepoRecordsResult: Decodable, Equatable, Sendable {
    let repoRecords: Bool
    private enum CodingKeys: String, CodingKey { case repoRecords = "repo_records" }
}

extension KnockClient {
    func projectInfo(_ project: String) async throws -> ProjectInfo {
        try await call("project.get", params: ProjectGetParams(project: project))
    }

    func projectDecisions(_ project: String, limit: Int, offset: Int) async throws -> ProjectDecisionsResult {
        try await call("project.decisions", params: ProjectDecisionsParams(project: project, limit: limit, offset: offset))
    }

    @discardableResult
    func setProjectTheme(id: String, enabled: Bool) async throws -> ProjectTheme {
        try await call("project.theme_toggle", params: ProjectThemeToggleParams(id: id, enabled: enabled))
    }

    @discardableResult
    func setProjectRepoRecords(_ project: String, enabled: Bool) async throws -> Bool {
        let result: ProjectRepoRecordsResult = try await call(
            "project.set_repo_records", params: ProjectRepoRecordsParams(project: project, enabled: enabled))
        return result.repoRecords
    }
}
