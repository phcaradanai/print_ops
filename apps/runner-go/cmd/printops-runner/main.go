// Command printops-runner is the PrintOps Go Runner, a production candidate
// for local printer gateway duties (discovery, job polling, execution, trace
// reporting). It runs in foreground "dev mode" and is intentionally compatible
// with the existing TypeScript runner and Fastify API.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"github.com/phcaradanai/print_ops/apps/runner-go/internal/api"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/config"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/discovery"
	fakediscovery "github.com/phcaradanai/print_ops/apps/runner-go/internal/discovery/fake"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/discovery/macos"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/discovery/network"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/discovery/windows"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/heartbeat"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/jobs"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/logging"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/printer/fake"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/printer/multi"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/printer/rawtcp"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/printer/winpool"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/service"
	"github.com/phcaradanai/print_ops/apps/runner-go/internal/telemetry"
)

func main() {
	cmd := service.Parse(os.Args[1:])
	err := service.Dispatch(cmd, runRunner)
	if err != nil {
		fmt.Fprintf(os.Stderr, "printops-runner: %v\n", err)
		os.Exit(1)
	}
}

// runRunner loads config, wires dependencies, and runs the loops until SIGINT.
func runRunner(ctx context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("config: %w", err)
	}

	log := logging.New(cfg.LogLevel)
	log.Info("printops-go-runner starting", "config", cfg.Redacted())
	if err := validateExecutorSupport(cfg); err != nil {
		return fmt.Errorf("executor: %w", err)
	}

	metrics := telemetry.NewMetrics()
	client := api.NewClient(cfg.APIBaseURL)

	reg, err := authenticateAndRegister(ctx, cfg, client, log)
	if err != nil {
		return err
	}
	if reg.ID == "" {
		return errors.New("register: API returned empty runner id")
	}
	runnerID := reg.ID
	log = log.With("runner_id", runnerID)
	log.Info("registered with API", "name", reg.Name, "status", reg.Status)

	// Select discovery backend.
	discoveryMode := cfg.ResolveDiscoveryMode()
	discoverer, err := buildDiscovery(discoveryMode, log)
	if err != nil {
		return err
	}

	// Build the multi-executor dispatcher. This registers ALL available
	// executors so the runner can dispatch per-job based on printer protocol.
	// This fixes the root cause of the "fake executor always used" bug.
	executor := buildDispatcher(cfg, log)

	// Graceful shutdown on SIGINT/SIGTERM.
	ctx, stop := signal.NotifyContext(ctx, syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Initial immediate discovery, then periodic loop.
	syncDiscoveryOnce(ctx, client, discoverer, runnerID, cfg.Hostname, cfg.OS, metrics, log)
	go runDiscoveryLoop(ctx, client, discoverer, runnerID, cfg.Hostname, cfg.OS, cfg.DiscoveryInterval, metrics, log)
	go (&network.Looper{Client: client, RunnerID: runnerID, Log: log}).Run(ctx)

	// Jobs loop runs in the foreground; heartbeat runs in a goroutine.
	jobLooper := jobs.New(client, executor, metrics, log, runnerID, string(discoveryMode), string(cfg.ExecutorMode), jobs.DefaultConfig(cfg.PollInterval))

	hb := &heartbeat.Looper{
		Client:   client,
		Metrics:  metrics,
		Log:      log,
		RunnerID: runnerID,
		Interval: cfg.HeartbeatInterval,
		State:    jobLooper,
	}
	go hb.Run(ctx)

	log.Info("runner ready", "poll_interval_ms", cfg.PollInterval.Milliseconds(), "executor", executor.Name())

	// The job poll/claim loop is gated by PRINTOPS_JOBS_ENABLED. Some
	// deployments (the desktop app) run this runner for printer discovery
	// only: the API executes jobs in-process via its own executor, so a
	// second claimant on the same queue would double-claim/double-print.
	// Heartbeat and discovery already run as goroutines above regardless.
	if cfg.JobsEnabled {
		jobLooper.Run(ctx)
	} else {
		log.Info("job polling disabled (PRINTOPS_JOBS_ENABLED=false) — discovery only")
		<-ctx.Done()
	}

	log.Info("runner stopped",
		"completed", jobLooper.Completed(), "failed", jobLooper.Failed(),
		"metrics", metrics.Snapshot())
	return nil
}

// Startup retry knobs. Variables rather than constants so tests can shrink them.
var (
	startupAuthInitialDelay = 1 * time.Second
	startupAuthMaxDelay     = 5 * time.Second
	startupAuthDeadline     = 2 * time.Minute
)

// authenticateAndRegister logs in and registers this runner, retrying while the
// API is not ready yet.
//
// Swarm ignores `depends_on`, so a runner task routinely starts before its API is
// listening — or while the API task is still opening SQLite, or draining on
// SIGTERM (HTTP 500/503). Exiting on the first failure turned that into a crash
// loop: noisy restarts, and a permanently dead runner whenever
// deploy.restart_policy.max_attempts was non-zero. Only transient failures are
// retried; a rejected credential still fails fast so a misconfiguration is not
// hidden behind an endless retry.
func authenticateAndRegister(
	ctx context.Context,
	cfg *config.Config,
	client *api.Client,
	log *logging.Logger,
) (*api.RegisterResponse, error) {
	deadline := time.Now().Add(startupAuthDeadline)
	delay := startupAuthInitialDelay

	for attempt := 1; ; attempt++ {
		reg, err := attemptAuthenticateAndRegister(ctx, cfg, client, log)
		if err == nil {
			return reg, nil
		}
		if !api.IsRetryable(err) || time.Now().After(deadline) {
			return nil, err
		}

		log.Warn("startup: API is not ready yet; retrying",
			"attempt", attempt,
			"error", err.Error(),
			"retry_in_ms", delay.Milliseconds())

		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
		delay *= 2
		if delay > startupAuthMaxDelay {
			delay = startupAuthMaxDelay
		}
	}
}

// attemptAuthenticateAndRegister performs one login + registration attempt.
func attemptAuthenticateAndRegister(
	ctx context.Context,
	cfg *config.Config,
	client *api.Client,
	log *logging.Logger,
) (*api.RegisterResponse, error) {
	// Auth: prefer explicit token; otherwise dev login.
	if cfg.Token != "" {
		client.Token = cfg.Token
		log.Info("auth: using provided runner token (redacted)")
	} else if cfg.BootstrapSecret != "" {
		log.Info("auth: exchanging desktop bootstrap credential")
		loginCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := client.LoginRunner(loginCtx, cfg.BootstrapSecret)
		cancel()
		if err != nil {
			return nil, fmt.Errorf("runner login: %w", err)
		}
		log.Info("auth: runner login succeeded")
	} else {
		log.Info("auth: no token set; performing dev login", "email", cfg.DevEmail)
		loginCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := client.Login(loginCtx, cfg.DevEmail, cfg.DevPassword)
		cancel()
		if err != nil {
			return nil, fmt.Errorf("dev login: %w", err)
		}
		log.Info("auth: dev login succeeded")
	}

	// Register (or re-register) the runner with the API.
	regCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	reg, err := client.Register(regCtx, api.RegisterRequest{
		Name:               cfg.RunnerName,
		Hostname:           cfg.Hostname,
		SupportedProtocols: supportedProtocols(cfg),
		Metadata: map[string]any{
			"os":                       cfg.OS,
			"arch":                     cfg.Arch,
			"version":                  cfg.Version,
			"executor_mode":            effectiveExecutorMode(cfg),
			"configured_executor_mode": string(cfg.ExecutorMode),
			"jobs_enabled":             cfg.JobsEnabled,
			"discovery_mode":           string(cfg.ResolveDiscoveryMode()),
			"network_printer_search":   true,
		},
		Os:       cfg.OS,
		Arch:     cfg.Arch,
		Version:  cfg.Version,
		RunnerID: cfg.RunnerID,
	})
	if err != nil {
		return nil, fmt.Errorf("register: %w", err)
	}
	return reg, nil
}

func effectiveExecutorMode(cfg *config.Config) string {
	if !cfg.JobsEnabled {
		return "disabled-discovery-only"
	}
	return string(cfg.ExecutorMode)
}

// validateExecutorSupport refuses a job-executing runner whose configured
// executor has no implementation. `cups` is accepted by the config parser but
// no CUPS executor exists yet; without this guard the runner would claim jobs
// for `cups://` printers and hand them to a fallback executor, reporting a
// success that never reached paper. A discovery-only runner (the station's
// normal setting) is still allowed.
func validateExecutorSupport(cfg *config.Config) error {
	if cfg.ExecutorMode != config.ExecutorCUPS || !cfg.JobsEnabled {
		return nil
	}
	return fmt.Errorf(
		"PRINTOPS_EXECUTOR_MODE=cups has no runner implementation; keep " +
			"PRINTOPS_JOBS_ENABLED=false so the station API executes CUPS jobs, " +
			"or use fake|windows-spooler|raw-tcp-9100",
	)
}

func supportedProtocols(cfg *config.Config) []string {
	if !cfg.JobsEnabled {
		return []string{}
	}
	return []string{"fake", "raw-tcp-9100", "windows-spooler", "zpl", "tspl"}
}

// buildDiscovery constructs the discovery backend for the given mode.
func buildDiscovery(mode config.DiscoveryMode, log *logging.Logger) (discovery.PrinterDiscovery, error) {
	switch mode {
	case config.DiscoveryFake:
		return fakediscovery.New(), nil
	case config.DiscoveryWindows:
		if runtime.GOOS != "windows" {
			log.Warn("windows discovery requested on non-windows OS; falling back to fake", "os", runtime.GOOS)
			return fakediscovery.New(), nil
		}
		return windows.New(log), nil
	case config.DiscoveryMacOS:
		if runtime.GOOS != "darwin" {
			log.Warn("macos discovery requested on non-darwin OS; falling back to fake", "os", runtime.GOOS)
			return fakediscovery.New(), nil
		}
		return macos.New(log), nil
	default:
		return fakediscovery.New(), nil
	}
}

// buildDispatcher constructs a multi-executor dispatcher that selects the
// correct executor per-job based on the printer protocol from the API.
//
// Registered executors:
//   - fake: no-op success executor (default fallback for dev/testing)
//   - raw-tcp-9100: sends raw bytes to network printers (ZPL/TSPL over TCP)
//   - windows-spooler: sends raw bytes via Windows spooler API (P/Invoke)
//
// The multi-dispatcher resolves aliases (e.g. "zpl" → rawtcp since ZPL is a
// payload format, not a transport protocol).
func buildDispatcher(cfg *config.Config, log *logging.Logger) *multi.Dispatcher {
	fakeExec := fake.New()
	rawTCPExec := rawtcp.New()

	// The Windows spooler executor confirms prints against the device's own
	// SNMP page counter when the printer answers; see internal/printer/winpool.
	winSpoolerExec := winpool.New()
	winSpoolerExec.SNMPEnabled = cfg.SNMPEnabled
	winSpoolerExec.SNMPCommunity = cfg.SNMPCommunity

	// No executor is the fallback: an unknown protocol must fail loudly. The
	// dispatcher used to default to the fake executor, so a `cups://` job on a
	// runner without a CUPS implementation reported SUCCESS without printing.
	dispatcher := multi.New(nil)
	dispatcher.Register("fake", fakeExec)
	dispatcher.Register("raw-tcp-9100", rawTCPExec)
	dispatcher.Register("raw_tcp_9100", rawTCPExec)
	dispatcher.Register("rawtcp", rawTCPExec)
	dispatcher.Register("zpl", rawTCPExec)  // ZPL is payload format; transport is raw TCP
	dispatcher.Register("tspl", rawTCPExec) // TSPL is payload format; transport is raw TCP
	dispatcher.Register("windows-spooler", winSpoolerExec)
	dispatcher.Register("windows_spooler", winSpoolerExec)
	dispatcher.Register("winspool", winSpoolerExec)

	if !cfg.JobsEnabled && cfg.ExecutorMode == config.ExecutorCUPS {
		log.Warn("PRINTOPS_EXECUTOR_MODE=cups is not implemented in the runner; this runner only discovers printers",
			"jobs_enabled", false)
	}
	log.Info("executor dispatcher configured",
		"protocols", []string{"fake", "raw-tcp-9100", "windows-spooler", "zpl", "tspl"},
		"unsupported_protocols_fail", true,
		"snmp_enabled", cfg.SNMPEnabled)

	return dispatcher
}

// runDiscoveryLoop periodically discovers and syncs printers until ctx cancels.
func runDiscoveryLoop(
	ctx context.Context,
	client *api.Client,
	d discovery.PrinterDiscovery,
	runnerID, hostname, osName string,
	interval time.Duration,
	metrics *telemetry.Metrics,
	log *logging.Logger,
) {
	if interval <= 0 {
		interval = 60 * time.Second
	}

	// Run immediate discovery on startup (do not wait for first tick)
	syncDiscoveryOnce(ctx, client, d, runnerID, hostname, osName, metrics, log)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			syncDiscoveryOnce(ctx, client, d, runnerID, hostname, osName, metrics, log)
		}
	}
}

// syncDiscoveryOnce runs one discovery+sync cycle.
func syncDiscoveryOnce(
	ctx context.Context,
	client *api.Client,
	d discovery.PrinterDiscovery,
	runnerID, hostname, osName string,
	metrics *telemetry.Metrics,
	log *logging.Logger,
) {
	dctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	t := telemetry.StartTimer()
	printers, err := d.Discover(dctx)
	durMs := t.ElapsedMs()
	metrics.Observe(telemetry.MetricDiscoveryMs, durMs)

	if err != nil {
		log.Warn("discovery failed", "error", err.Error(), "duration_ms", durMs)
		return
	}
	log.Info("discovery completed", "count", len(printers), "duration_ms", durMs)

	// Map internal model to API-facing camelCase DTO before syncing.
	items := api.ToDiscoverySyncItems(printers, hostname, osName)

	syncCtx, syncCancel := context.WithTimeout(ctx, 10*time.Second)
	defer syncCancel()
	if err := client.SyncDiscovery(syncCtx, runnerID, items); err != nil {
		log.Warn("discovery sync failed", "error", err.Error())
		return
	}
	log.Info("discovery synced", "count", len(items))
}
