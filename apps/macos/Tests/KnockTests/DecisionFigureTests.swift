import Testing
@testable import Knock

/// WAG-435: the figure of an open decision row.
@Suite struct DecisionFigureTests {
    @Test func besideFromTheLimitUp() {
        #expect(DecisionFigureLayout.isBeside(rowWidth: 564))
        #expect(DecisionFigureLayout.isBeside(rowWidth: DecisionFigureLayout.besideWidth))
        #expect(!DecisionFigureLayout.isBeside(rowWidth: 470))
    }

    @Test func besideFigureTakesAboutHalfTheContent() {
        // A row 564 pt wide has 500 pt of content: the figure is about 46% of the row.
        let width = DecisionFigureLayout.besideFigureWidth(contentWidth: 500)
        #expect(width == 230)
    }

    @Test func stackedPictureIsAtMost180() {
        #expect(DecisionFigureLayout.pictureHeight(width: 600, stacked: true) <= 180)
    }

    @Test func besidePictureHeightStaysInLimits() {
        #expect(DecisionFigureLayout.pictureHeight(width: 100, stacked: false) == DecisionFigureLayout.besideMinHeight)
        #expect(DecisionFigureLayout.pictureHeight(width: 2000, stacked: false) == DecisionFigureLayout.besideMaxHeight)
        #expect(DecisionFigureLayout.pictureHeight(width: 270, stacked: false) == 152)
    }

    @Test func instantAnchorScriptDoesNotOutline() {
        let instant = ArtifactTabs.anchorScript("a", instant: true)
        #expect(instant.contains("instant"))
        #expect(instant.contains("if(true)return;"))
        #expect(ArtifactTabs.anchorScript("a").contains("smooth"))
    }
}
