package api

import (
	"errors"
	"fmt"
	"net/http"
	"syscall"
	"testing"
)

// The startup retry loop depends on this classification: transient API states
// (still booting, draining, 5xx) are retried, a rejected credential is not.
func TestIsRetryableClassifiesFailures(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"nil", nil, false},
		{"503 service unavailable", &HTTPError{StatusCode: http.StatusServiceUnavailable}, true},
		{"500 internal error", &HTTPError{StatusCode: http.StatusInternalServerError}, true},
		{"429 too many requests", &HTTPError{StatusCode: http.StatusTooManyRequests}, true},
		{"408 request timeout", &HTTPError{StatusCode: http.StatusRequestTimeout}, true},
		{"401 rejected credential", &HTTPError{StatusCode: http.StatusUnauthorized}, false},
		{"403 forbidden", &HTTPError{StatusCode: http.StatusForbidden}, false},
		{"404 missing route", &HTTPError{StatusCode: http.StatusNotFound}, false},
		{"wrapped 503", fmt.Errorf("dev login: %w", &HTTPError{StatusCode: http.StatusServiceUnavailable}), true},
		{"connection refused", fmt.Errorf("dev login: %w", syscall.ECONNREFUSED), true},
		{"decode failure", errors.New("decode body: unexpected end of JSON input"), false},
	}

	for _, tc := range cases {
		if got := IsRetryable(tc.err); got != tc.want {
			t.Errorf("%s: IsRetryable = %v, want %v", tc.name, got, tc.want)
		}
	}
}

// Existing callers match on the message text ("HTTP 404"), so the typed error
// must keep the historical format.
func TestHTTPErrorKeepsMessageFormat(t *testing.T) {
	err := &HTTPError{StatusCode: http.StatusNotFound, Body: `{"error":"Not found"}`}
	if got, want := err.Error(), `HTTP 404: {"error":"Not found"}`; got != want {
		t.Fatalf("message = %q, want %q", got, want)
	}
}
