import Foundation
import Testing
@testable import Waffled

@Suite struct DictationMergeTests {
    @Test func untouchedTextFollowsTheTranscript() {
        var m = DictationMerge(startingFrom: "")
        var field = ""
        for t in ["soccer", "soccer practice two", "soccer practice Tuesday"] {
            field = m.text(for: t, current: field)
            #expect(field == t)
        }
    }

    @Test func anEditMadeWhileListeningSurvives() {
        var m = DictationMerge(startingFrom: "")
        var field = m.text(for: "soccer practise", current: "")
        field = "Soccer practice"
        field = m.text(for: "soccer practise Tuesday", current: field)
        #expect(field == "Soccer practice Tuesday")
        field = m.text(for: "soccer practise Tuesday at four", current: field)
        #expect(field == "Soccer practice Tuesday at four")
    }

    @Test func aSecondEditSurvivesToo() {
        var m = DictationMerge(startingFrom: "")
        _ = m.text(for: "milk", current: "")
        var field = m.text(for: "milk eggs", current: "Oat milk")
        #expect(field == "Oat milk eggs")
        field = m.text(for: "milk eggs bread", current: "Oat milk, eggs")
        #expect(field == "Oat milk, eggs bread")
    }

    @Test func wordsTypedBeforeListeningAreKept() {
        var m = DictationMerge(startingFrom: "Dentist")
        #expect(m.text(for: "Tuesday at two", current: "Dentist") == "Dentist Tuesday at two")
    }

    @Test func clearingTheFieldStartsOverFromTheNextWord() {
        var m = DictationMerge(startingFrom: "")
        _ = m.text(for: "um soccer", current: "")
        #expect(m.text(for: "um soccer dentist", current: "") == "dentist")
    }

    @Test func aRepeatedTranscriptDoesNotUndoAnEdit() {
        var m = DictationMerge(startingFrom: "")
        _ = m.text(for: "soccer", current: "")
        #expect(m.text(for: "soccer", current: "Football") == "Football")
    }
}
