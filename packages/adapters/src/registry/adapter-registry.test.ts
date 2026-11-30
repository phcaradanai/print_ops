import { describe, expect, it } from 'vitest';
import type { PrinterAdapterPort } from '@printerops/domain';
import { AdapterRegistry, canonicalProtocol } from './adapter-registry.js';

function stubAdapter(protocol: string, adapterName: string): PrinterAdapterPort {
  const notImplemented = async () => {
    throw new Error('not used in this test');
  };
  return {
    protocol,
    adapterName,
    detect: notImplemented as PrinterAdapterPort['detect'],
    getStatus: notImplemented as PrinterAdapterPort['getStatus'],
    getCapabilities: notImplemented as PrinterAdapterPort['getCapabilities'],
    executeCommand: notImplemented as PrinterAdapterPort['executeCommand'],
    printTestPage: notImplemented as PrinterAdapterPort['printTestPage'],
    listQueue: notImplemented as PrinterAdapterPort['listQueue'],
    cancelJob: notImplemented as PrinterAdapterPort['cancelJob'],
  };
}

describe('AdapterRegistry protocol aliases', () => {
  it('collapses every spelling of the raw TCP transport to one canonical name', () => {
    for (const spelling of ['raw_tcp_9100', 'raw-tcp-9100', 'RAW-TCP-9100', 'rawtcp', 'tcp', 'socket://x']) {
      expect(canonicalProtocol(spelling), spelling).toBe('raw_tcp_9100');
    }
    expect(canonicalProtocol('Windows-Spooler')).toBe('windows_spooler');
  });

  it('resolves a printer stored as raw_tcp_9100 to the registered adapter', () => {
    const registry = new AdapterRegistry();
    const adapter = stubAdapter('raw_tcp_9100', 'RawTcp9100Adapter');
    registry.registerAdapter(adapter);

    expect(registry.getAdapterByProtocol('raw_tcp_9100')).toBe(adapter);
    expect(registry.getAdapterByProtocol('raw-tcp-9100')).toBe(adapter);
    expect(registry.getAdapterByProtocol('RAW_TCP_9100')).toBe(adapter);
    expect(registry.hasAdapter('tcp')).toBe(true);
    expect(registry.listAdapters()).toEqual([{ protocol: 'raw_tcp_9100', adapterName: 'RawTcp9100Adapter' }]);
  });

  it('names the registered protocols when a printer protocol has no adapter', () => {
    const registry = new AdapterRegistry();
    registry.registerAdapter(stubAdapter('fake', 'FakePrinterAdapter'));

    expect(() => registry.getAdapterByProtocol('ipp')).toThrowError(
      /No adapter registered for protocol: ipp \(canonical: ipp\)\. Registered: fake/,
    );
  });
});
