package rawtcp

import (
	"bytes"
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/phcaradanai/print_ops/apps/runner-go/internal/printer"
)

type recordingDialer struct {
	mu    sync.Mutex
	dials int
	conns []*recordingConn
}

func (d *recordingDialer) DialContext(_ context.Context, _, _ string) (Conn, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.dials++
	conn := &recordingConn{}
	d.conns = append(d.conns, conn)
	return conn, nil
}

type recordingConn struct {
	mu      sync.Mutex
	writes  int
	bytes   int
	payload []byte
	closed  int
}

func (c *recordingConn) Write(payload []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.writes++
	c.bytes += len(payload)
	c.payload = append(c.payload, payload...)
	return len(payload), nil
}

func (c *recordingConn) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed++
	return nil
}

// observedBytes is the number of payload bytes that actually reached the fake
// socket. It is the assertion surface for "nothing was written".
func (c *recordingConn) observedBytes() []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]byte(nil), c.payload...)
}

func rawJob(id, address string) printer.PrintJob {
	return printer.PrintJob{
		JobID:           id,
		MimeType:        "application/zpl",
		RenderedPayload: []byte("^XA^XZ"),
		Options: map[string]string{
			"rawtcp_address": address,
			"rawtcp_port":    "9100",
		},
	}
}

func TestExecute_ReusesConnectionForSequentialJobsOnSamePrinter(t *testing.T) {
	dialer := &recordingDialer{}
	exec := New()
	exec.Dialer = dialer
	t.Cleanup(func() { _ = exec.Close() })

	first, err := exec.Execute(context.Background(), rawJob("a", "192.0.2.10"))
	if err != nil || first.Status != printer.StatusSuccess {
		t.Fatalf("first execute = %#v, %v", first, err)
	}
	second, err := exec.Execute(context.Background(), rawJob("b", "192.0.2.10"))
	if err != nil || second.Status != printer.StatusSuccess {
		t.Fatalf("second execute = %#v, %v", second, err)
	}

	if dialer.dials != 1 {
		t.Fatalf("dial count = %d, want 1", dialer.dials)
	}
	if second.Evidence["connection_reused"] != true {
		t.Fatalf("second connection_reused = %#v, want true", second.Evidence["connection_reused"])
	}
	if dialer.conns[0].writes != 2 {
		t.Fatalf("writes = %d, want 2", dialer.conns[0].writes)
	}
}

func TestExecute_UsesIndependentSessionsForDifferentPrinters(t *testing.T) {
	dialer := &recordingDialer{}
	exec := New()
	exec.Dialer = dialer
	t.Cleanup(func() { _ = exec.Close() })

	_, _ = exec.Execute(context.Background(), rawJob("a", "192.0.2.10"))
	_, _ = exec.Execute(context.Background(), rawJob("b", "192.0.2.11"))
	_, _ = exec.Execute(context.Background(), rawJob("c", "192.0.2.10"))

	if dialer.dials != 2 {
		t.Fatalf("dial count = %d, want 2 (one per printer)", dialer.dials)
	}
}

func TestExecute_CanDisableConnectionReuseForUnsupportedPrinters(t *testing.T) {
	dialer := &recordingDialer{}
	exec := New()
	exec.Dialer = dialer
	exec.EnableConnectionReuse = false

	_, _ = exec.Execute(context.Background(), rawJob("a", "192.0.2.10"))
	_, _ = exec.Execute(context.Background(), rawJob("b", "192.0.2.10"))

	if dialer.dials != 2 {
		t.Fatalf("dial count = %d, want 2", dialer.dials)
	}
	if dialer.conns[0].closed != 1 || dialer.conns[1].closed != 1 {
		t.Fatalf("connections were not closed: %#v", dialer.conns)
	}
}

// nativeMIMEJob is a job whose payload is already in a printer language.
func nativeMIMEJob(mimeType string) printer.PrintJob {
	job := rawJob("native", "192.0.2.10")
	job.MimeType = mimeType
	return job
}

func TestExecute_SendsNativePrinterLanguagesUnchanged(t *testing.T) {
	payload := []byte("^XA^FO40,40^A0N,40,40^FDOK^FS^XZ")
	native := []string{
		"application/zpl",
		"application/vnd.zebra-zpl",
		"application/tspl",
		"application/epl",
		"application/pcl",
		"application/dpl",
		"application/vnd.datamax-dpl",
		"text/x-dpl",
		"application/escpos",
		// Parameters and casing are normalized, not rejected.
		"Application/ZPL; charset=utf-8",
	}
	for _, mimeType := range native {
		t.Run(mimeType, func(t *testing.T) {
			dialer := &recordingDialer{}
			exec := New()
			exec.Dialer = dialer
			t.Cleanup(func() { _ = exec.Close() })

			job := nativeMIMEJob(mimeType)
			job.RenderedPayload = payload
			result, err := exec.Execute(context.Background(), job)
			if err != nil {
				t.Fatalf("execute error = %v", err)
			}
			if result.Status != printer.StatusSuccess {
				t.Fatalf("status = %s, want SUCCESS (%#v)", result.Status, result)
			}
			if dialer.dials != 1 || len(dialer.conns) != 1 {
				t.Fatalf("dial count = %d, want 1", dialer.dials)
			}
			if got := dialer.conns[0].observedBytes(); !bytes.Equal(got, payload) {
				t.Fatalf("payload written = %q, want %q", got, payload)
			}
		})
	}
}

func TestExecute_RejectsNonNativePayloadWithoutWritingOrConnecting(t *testing.T) {
	rejected := []struct {
		mimeType    string
		wantInCause string
	}{
		{mimeType: "text/html", wantInCause: "HTML (text/html)"},
		{mimeType: "text/plain", wantInCause: "plain text (text/plain)"},
		{mimeType: "application/pdf", wantInCause: "a PDF (application/pdf)"},
		{mimeType: "application/json", wantInCause: "JSON data"},
		{mimeType: "image/png", wantInCause: "an image (image/png)"},
		{mimeType: "", wantInCause: "an unrecognised document type"},
		{mimeType: "application/octet-stream", wantInCause: "not a native printer language"},
	}
	for _, tc := range rejected {
		name := tc.mimeType
		if name == "" {
			name = "<empty mime type>"
		}
		t.Run(name, func(t *testing.T) {
			dialer := &recordingDialer{}
			exec := New()
			exec.Dialer = dialer
			t.Cleanup(func() { _ = exec.Close() })

			job := rawJob("rejected", "192.0.2.10")
			job.MimeType = tc.mimeType
			result, err := exec.Execute(context.Background(), job)
			if err != nil {
				t.Fatalf("execute returned an error instead of a FAILED result: %v", err)
			}
			if result == nil || result.Status != printer.StatusFailed {
				t.Fatalf("result = %#v, want FAILED", result)
			}
			if result.Evidence["error_code"] != errCodeNativePayloadRequired {
				t.Fatalf("error_code = %#v, want %s", result.Evidence["error_code"], errCodeNativePayloadRequired)
			}
			if result.Evidence["bytes_written"] != 0 {
				t.Fatalf("bytes_written = %#v, want 0", result.Evidence["bytes_written"])
			}
			if result.Err == nil || !strings.Contains(result.Err.Error(), errCodeNativePayloadRequired) {
				t.Fatalf("result.Err = %v, want it to carry %s", result.Err, errCodeNativePayloadRequired)
			}
			if !strings.Contains(result.SafeMessage, "native printer language") {
				t.Fatalf("SafeMessage = %q, want it to state the native-language requirement", result.SafeMessage)
			}
			if !strings.Contains(result.SafeMessage, tc.wantInCause) {
				t.Fatalf("SafeMessage = %q, want it to name %q", result.SafeMessage, tc.wantInCause)
			}

			// Defence in depth: the executor rejects before it even resolves the
			// address, so the fake printer never sees a connection, let alone a
			// byte of the non-native document.
			if dialer.dials != 0 || len(dialer.conns) != 0 {
				t.Fatalf("dialer was used for a rejected payload: dials = %d, conns = %d", dialer.dials, len(dialer.conns))
			}
			for index, conn := range dialer.conns {
				if got := conn.observedBytes(); len(got) != 0 {
					t.Fatalf("conn %d received %q, want no bytes", index, got)
				}
			}
		})
	}
}

// A rejected job must not poison the pooled session: the next native job to the
// same printer still connects and prints.
func TestExecute_RejectedJobLeavesConnectionPoolUsable(t *testing.T) {
	dialer := &recordingDialer{}
	exec := New()
	exec.Dialer = dialer
	t.Cleanup(func() { _ = exec.Close() })

	rejectedJob := rawJob("rejected", "192.0.2.10")
	rejectedJob.MimeType = "text/html"
	rejected, err := exec.Execute(context.Background(), rejectedJob)
	if err != nil || rejected.Status != printer.StatusFailed {
		t.Fatalf("rejected execute = %#v, %v", rejected, err)
	}

	accepted, err := exec.Execute(context.Background(), rawJob("native", "192.0.2.10"))
	if err != nil || accepted.Status != printer.StatusSuccess {
		t.Fatalf("native execute = %#v, %v", accepted, err)
	}
	if dialer.dials != 1 {
		t.Fatalf("dial count = %d, want 1 (rejection must not dial)", dialer.dials)
	}
	if got := dialer.conns[0].observedBytes(); !bytes.Equal(got, []byte("^XA^XZ")) {
		t.Fatalf("bytes written = %q, want only the native payload", got)
	}
}
