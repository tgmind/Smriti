import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { App } from '../../App';
import { ProfileTab } from '../ProfileTab';
import { GoogleDriveStorage } from '../GoogleDriveStorage';
import { googleDriveService } from '../../services/googleDrive';
import {
  DEFAULT_USER_SETTINGS,
  THEME_SCHEMA_V2_KEY,
  loadUserSettings,
  saveUserSettings,
} from '../../services/supabase';
import { UserSettings, StorageOverview } from '../../types';

describe('Auth Gate, Complete Guest Mode Removal & Light Theme Migration', () => {
  let mockStore: Record<string, string> = {};

  beforeEach(() => {
    mockStore = {};
    const storageMock = {
      getItem: vi.fn((k: string) => mockStore[k] ?? null),
      setItem: vi.fn((k: string, v: string) => {
        mockStore[k] = String(v);
      }),
      removeItem: vi.fn((k: string) => {
        delete mockStore[k];
      }),
      clear: vi.fn(() => {
        mockStore = {};
      }),
      key: vi.fn((i: number) => Object.keys(mockStore)[i] ?? null),
      get length() {
        return Object.keys(mockStore).length;
      },
    };

    Object.defineProperty(globalThis, 'localStorage', {
      value: storageMock,
      writable: true,
      configurable: true,
    });

    if (typeof (globalThis as any).window === 'undefined') {
      (globalThis as any).window = globalThis;
    }

    googleDriveService.disconnect();
    vi.restoreAllMocks();
  });

  it('gates unauthenticated users at AuthScreen even if stale smriti_guest_mode=true exists in storage', () => {
    mockStore['smriti_guest_mode'] = 'true';
    mockStore['smriti_guest_subjects'] = JSON.stringify([
      { id: 'guest-1', name: 'Guest Physics', icon_name: 'BookOpen', color_hex: '#241F3B', sort_order: 1 },
    ]);

    const html = renderToString(<App />);

    expect(html).toContain('Continue with Google');
    expect(html).not.toContain('Explore as Guest');
    expect(html).not.toContain('Offline Guest Mode');
    expect(html).not.toContain('Guest Mode');
    expect(html).not.toContain('Guest Physics');
  });

  it('renders authenticated workspace cleanly with zero Guest Mode banner', () => {
    googleDriveService.setAccessToken('mock-token-auth-user', 3600);
    mockStore['smriti_subjects'] = JSON.stringify([
      { id: 'general', name: 'General', icon_name: 'BookOpen', color_hex: '#241F3B', sort_order: 1 },
    ]);

    const html = renderToString(<App />);

    expect(html).toContain('Smriti Library');
    expect(html).not.toContain('Offline Guest Mode');
    expect(html).not.toContain('Guest Mode');
    expect(html).not.toContain('Guest Scholar');
  });

  it('ProfileTab and GoogleDriveStorage contain zero Guest Mode UI or controls', () => {
    const mockSettings: UserSettings = {
      ...DEFAULT_USER_SETTINGS,
      theme_mode: 'light',
    };
    const mockStorage: StorageOverview = {
      cachedAudioBytes: 0,
      explicitDownloadsBytes: 0,
      metadataDbBytes: 0,
      pendingSyncCount: 0,
    };

    const profileHtml = renderToString(
      <ProfileTab
        userSettings={mockSettings}
        storageInfo={mockStorage}
        audioItems={[]}
        revisionItems={[]}
        dailyStats={[]}
        isDriveConnected={false}
        onUpdateSettings={vi.fn()}
        onConnectDrive={vi.fn()}
        onDisconnectDrive={vi.fn()}
        onClearCache={vi.fn()}
      />
    );

    const driveHtml = renderToString(
      <GoogleDriveStorage
        audioItems={[]}
        isDriveConnected={false}
        onConnectDrive={vi.fn()}
        onDisconnectDrive={vi.fn()}
      />
    );

    for (const html of [profileHtml, driveHtml]) {
      expect(html).not.toContain('Guest Scholar');
      expect(html).not.toContain('Offline Guest Mode');
      expect(html).not.toContain('Exit Guest Mode');
      expect(html).not.toContain('Return to Welcome Screen');
    }
  });

  it('migrates legacy v1.2.0 dark and system theme_mode settings to crisp light UI on v2 upgrade', () => {
    // Simulate legacy v1.2.0 user with theme_mode: 'dark' and no v2 schema flag
    mockStore['smriti_theme_mode'] = 'dark';
    mockStore['smriti_settings'] = JSON.stringify({
      ...DEFAULT_USER_SETTINGS,
      theme_mode: 'dark',
    });

    const migrated = loadUserSettings('scholar@example.com');
    expect(migrated.theme_mode).toBe('light');
    expect(mockStore[THEME_SCHEMA_V2_KEY]).toBe('1');
    expect(mockStore['smriti_theme_mode']).toBe('light');

    // Explicit user choice to switch to Dark Sanctum after v2 migration is preserved
    saveUserSettings({ ...migrated, theme_mode: 'dark' }, 'scholar@example.com');
    const explicitDark = loadUserSettings('scholar@example.com');
    expect(explicitDark.theme_mode).toBe('dark');
    expect(mockStore['smriti_theme_mode']).toBe('dark');
  });

  it('normalizes legacy system theme_mode to light', () => {
    mockStore[THEME_SCHEMA_V2_KEY] = '1';
    mockStore['smriti_settings_scholar@example.com'] = JSON.stringify({
      ...DEFAULT_USER_SETTINGS,
      theme_mode: 'system',
    });

    const loaded = loadUserSettings('scholar@example.com');
    expect(loaded.theme_mode).toBe('light');
  });
});
