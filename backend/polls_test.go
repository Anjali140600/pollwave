package main

import (
	"strings"
	"testing"
)

func TestDraft(t *testing.T) {
	for _, tc := range []struct {
		q      string
		labels []string
		valid  bool
	}{
		{"  Go? ", []string{" Red ", "Blue"}, true},
		{"  ", []string{"Red", "Blue"}, false},
		{"Q", []string{"red", " RED "}, false},
		{"Q", []string{"red"}, false},
		{"Q", []string{"red", "blue\ncyan"}, false},
		{strings.Repeat("界", 160), []string{"A", "B"}, true},
		{strings.Repeat("界", 161), []string{"A", "B"}, false},
		{"Q", []string{"A", strings.Repeat("B", 81)}, false},
	} {
		d := draft{tc.q, tc.labels}
		if ok := d.validate() == ""; ok != tc.valid {
			t.Errorf("unexpected validation for %+v", tc)
		}
		if tc.valid && (d.Question != strings.TrimSpace(tc.q) || d.Options[0] != strings.TrimSpace(tc.labels[0])) {
			t.Fatal("whitespace not trimmed")
		}
	}
}
