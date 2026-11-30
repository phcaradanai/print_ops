package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/phcaradanai/print_ops/apps/runner-go/internal/api"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/config"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/logging"
)

// fastRetry shrinks the startup backoff so tests do not wait seconds.
func fastRetry(t *testing.T) {
	t.Helper()
	prevInitial, prevMax, prevDeadline := startupAuthInitialDelay, startupAuthMaxDelay, startupAuthDeadline
	startupAuthInitialDelay = 5 * time.Millisecond
	startupAuthMaxDelay = 20 * time.Millisecond
	startupAuthDeadline = 5 * time.Second
	t.Cleanup(func() {
		startupAuthInitialDelay, startupAuthMaxDelay, startupAuthDeadline = prevInitial, prevMax, prevDeadline
	})
}

func testConfig(url string) *config.Config {
	return &config.Config{
		APIBaseURL:  url,
		RunnerName:  "printops-runner-test",
		Hostname:    "test-host",
		DevEmail:    "admin@printerops.local",
		DevPassword: "Dev-password1!",
	}
}

// A Swarm runner task starts before its API is listening. The initial login used
// to be fatal, so the task crash-looped; it must now retry until the API answers.
func TestAuthenticateAndRegisterRetriesWhileAPIStarts(t *testing.T) {
	fastRetry(t)

	var logins int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth/login":
			// Behave like the API while its store is closing: 503 for the first
			// two attempts, then a token.
			if atomic.AddInt32(&logins, 1) <= 2 {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"statusCode":503,"message":"database is shutting down"}`))
				return
			}
			_, _ = w.Write([]byte(`{"token":"jwt-token"}`))
		case "/runners/register":
			_, _ = w.Write([]byte(`{"id":"runner-1","name":"printops-runner-test","status":"online"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	cfg := testConfig(server.URL)
	client := api.NewClient(cfg.APIBaseURL)

	reg, err := authenticateAndRegister(context.Background(), cfg, client, logging.New("error"))
	if err != nil {
		t.Fatalf("startup must survive a temporarily unavailable API, got %v", err)
	}
	if reg.ID != "runner-1" {
		t.Fatalf("runner id = %q, want runner-1", reg.ID)
	}
	if got := atomic.LoadInt32(&logins); got < 3 {
		t.Fatalf("expected the login to be retried, got %d attempts", got)
	}
}

// A rejected credential must not be retried: a wrong password cannot fix itself,
// and retrying would keep the task alive in a permanent failure state.
func TestAuthenticateAndRegisterFailsFastOnRejectedCredential(t *testing.T) {
	fastRetry(t)

	var logins int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/auth/login" {
			atomic.AddInt32(&logins, 1)
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"Invalid credentials"}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	cfg := testConfig(server.URL)
	client := api.NewClient(cfg.APIBaseURL)

	if _, err := authenticateAndRegister(context.Background(), cfg, client, logging.New("error")); err == nil {
		t.Fatal("expected a rejected credential to fail the startup")
	}
	if got := atomic.LoadInt32(&logins); got != 1 {
		t.Fatalf("a 401 must not be retried, got %d attempts", got)
	}
}

// Cancellation (SIGTERM during startup) must stop the retry loop immediately.
func TestAuthenticateAndRegisterStopsWhenCancelled(t *testing.T) {
	prevInitial, prevMax, prevDeadline := startupAuthInitialDelay, startupAuthMaxDelay, startupAuthDeadline
	startupAuthInitialDelay = 50 * time.Millisecond
	startupAuthMaxDelay = 50 * time.Millisecond
	startupAuthDeadline = time.Minute
	t.Cleanup(func() {
		startupAuthInitialDelay, startupAuthMaxDelay, startupAuthDeadline = prevInitial, prevMax, prevDeadline
	})

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()

	cfg := testConfig(server.URL)
	client := api.NewClient(cfg.APIBaseURL)

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()

	if _, err := authenticateAndRegister(ctx, cfg, client, logging.New("error")); err == nil {
		t.Fatal("expected cancellation to surface as an error")
	}
}
