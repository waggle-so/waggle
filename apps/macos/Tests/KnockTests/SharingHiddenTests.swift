import Foundation
import Testing
@testable import Knock

/// Operator decision 8 Nov (case c_186e3e80): the daemon's SHARING_AVAILABLE hides Sharing. The app hides the
/// Experimental and Account pages and every share action. Since 11 Dec Sharing is on, as an experimental feature:
/// the Experimental page holds its switch, and Account shows only while the switch is on.
@MainActor
struct SharingHiddenTests {
    @Test func hiddenSharingDropsTheSharingAndAccountPages() {
        let pages = SettingsPage.visible(sharingAvailable: false)
        #expect(!pages.contains(.experimental))
        #expect(!pages.contains(.account))
        #expect(pages.contains(.agents))
        #expect(!SettingsPage.visible(sharingAvailable: false, sharingOn: true).contains(.account))
        #expect(SettingsPage.visible(sharingAvailable: true, sharingOn: true) == SettingsPage.allCases)
    }

    @Test func availableSharingShowsExperimentalAndAccountOnlyWhenOn() {
        let off = SettingsPage.visible(sharingAvailable: true, sharingOn: false)
        #expect(off.contains(.experimental))
        #expect(!off.contains(.account))
        #expect(SettingsPage.visible(sharingAvailable: true, sharingOn: true).contains(.account))
    }

    @Test func turningSharingOffLeavesAccountForExperimental() async {
        let on = SharingState(enabled: true, sharedCount: 0, share: nil, comments: [], error: nil, available: true)
        let off = SharingState(enabled: false, sharedCount: 0, share: nil, comments: [], error: nil, available: true)
        let nav = SettingsNavigationModel(environment: ["KNOCK_SETTINGS_PAGE": "account"])
        await nav.loadSharing { on }
        #expect(nav.selected == .account)
        await nav.loadSharing { off }
        #expect(nav.selected == .experimental)
        #expect(!nav.visiblePages.contains(.account))
    }

    @Test func anOlderDaemonReadsAsAvailable() throws {
        let json = #"{"enabled":false,"shared_count":0,"share":null,"comments":[],"error":null}"#
        let state = try JSONDecoder().decode(SharingState.self, from: Data(json.utf8))
        #expect(state.available)
    }

    @Test func theDaemonSaysHiddenSoTheShareButtonStaysAway() async throws {
        let json = #"{"available":false,"enabled":false,"shared_count":0,"share":null,"comments":[],"error":null}"#
        let state = try JSONDecoder().decode(SharingState.self, from: Data(json.utf8))
        #expect(!state.available)
        #expect(!ShareSheetLogic.showsButton(enabled: state.enabled, isShared: state.share != nil))

        let nav = SettingsNavigationModel(environment: ["KNOCK_SETTINGS_PAGE": "sharing"])
        await nav.loadSharing { state }
        #expect(!nav.sharingAvailable)
        #expect(nav.selected == .agents)
        #expect(!nav.visiblePages.contains(.experimental))
    }
}
