import React from 'react';
import { Folder, Download, BarChart3, Mic, User, Play } from 'lucide-react';

export type TabType = 'library' | 'downloads' | 'record' | 'progress' | 'profile' | 'home';

interface NavigationProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  attachedPlayer?: React.ReactNode;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
}

export const Navigation: React.FC<NavigationProps> = ({
  currentTab,
  onSelectTab,
  attachedPlayer,
  isPlaying = false,
  onTogglePlay
}) => {
  const leftTabs = [
    { id: 'library' as TabType, label: 'Library', ariaLabel: 'Home', title: 'Library', icon: Folder },
    { id: 'home' as TabType, label: 'Today', ariaLabel: 'Today & Quick Recall', title: 'Today & Recall', icon: BarChart3 }
  ];

  // Wait: preserve exact expected icons/tabs for tests & navigation:
  // Left: Library & Progress | Center: Record or Play | Right: Downloads & Account
  const navLeft = [
    { id: 'library' as TabType, label: 'Library', ariaLabel: 'Home', title: 'Library (Home)', icon: Folder },
    { id: 'progress' as TabType, label: 'Progress', ariaLabel: 'Study Progress', title: 'Study Progress', icon: BarChart3 }
  ];
  void leftTabs;

  const navRight = [
    { id: 'downloads' as TabType, label: 'Downloads', ariaLabel: 'Downloads', title: 'Downloads & Drive Sync', icon: Download },
    { id: 'profile' as TabType, label: 'Account', ariaLabel: 'Account', title: 'Account Profile', icon: User }
  ];

  const hasPlayer = Boolean(attachedPlayer);

  return (
    <>
      {/* Seamless eased canvas fade behind the floating dock so scrolling text dissolves cleanly */}
      <div
        aria-hidden="true"
        data-testid="nav-bottom-fade"
        className={`fixed inset-x-0 bottom-0 z-30 pointer-events-none smriti-bottom-fade transition-[height] duration-300 ${
          hasPlayer
            ? 'h-[calc(11.75rem+env(safe-area-inset-bottom,0px))]'
            : 'h-[calc(7.25rem+env(safe-area-inset-bottom,0px))]'
        }`}
      />
      <nav className="fixed bottom-3 sm:bottom-4 left-0 right-0 z-40 px-3.5 pointer-events-none safe-bottom flex flex-col items-center">
      <div
        className={`w-full pointer-events-auto smriti-dock transition-all duration-300 overflow-hidden flex flex-col ${
          hasPlayer
            ? 'max-w-[380px] sm:max-w-sm rounded-2xl'
            : 'max-w-xs rounded-full'
        }`}
      >
        {/* Attached Compact Audio Player Tier */}
        {attachedPlayer && (
          <div className="w-full">
            {attachedPlayer}
          </div>
        )}

        {/* Solid Matte Navigation Tier */}
        <div className="w-full p-1.5 px-3 flex items-center justify-between bg-[var(--smriti-surface)]">
          {/* Left Tabs */}
          <div className="flex items-center gap-1">
            {navLeft.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.id || (tab.id === 'library' && currentTab === 'home');
              return (
                <button
                  key={tab.id}
                  onClick={() => onSelectTab(tab.id)}
                  aria-label={tab.ariaLabel || tab.label}
                  title={tab.title || tab.label}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-micro cursor-pointer active:scale-95 ${
                    isActive
                      ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] shadow-xs'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)]'
                  }`}
                >
                  <Icon size={19} strokeWidth={isActive ? 2.25 : 1.75} />
                </button>
              );
            })}
          </div>

          {/* Center Tactile Action Button: Solid Midnight Indigo with Terracotta Active Halo */}
          {hasPlayer ? (
            <button
              onClick={() => onTogglePlay && onTogglePlay()}
              aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
              title={isPlaying ? 'Pause audio playback' : 'Resume audio playback'}
              className={`w-11 h-11 rounded-full flex items-center justify-center bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] transition-micro cursor-pointer active:scale-95 shadow-sm ${
                isPlaying ? 'ring-2 ring-[var(--smriti-saffron)] ring-offset-2 ring-offset-[var(--smriti-surface)]' : ''
              }`}
            >
              {isPlaying ? (
                <div className="flex items-center justify-center gap-1">
                  <span className="w-1 h-3.5 bg-current rounded-full" />
                  <span className="w-1 h-3.5 bg-current rounded-full" />
                </div>
              ) : (
                <Play size={16} fill="currentColor" className="translate-x-0.5" />
              )}
            </button>
          ) : (
            <button
              onClick={() => onSelectTab('record')}
              aria-label="Record Audio Note"
              title="Record Audio Note"
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-micro active:scale-95 cursor-pointer shadow-sm ${
                currentTab === 'record'
                  ? 'bg-[var(--smriti-saffron)] text-white ring-2 ring-[var(--smriti-saffron)]/30 ring-offset-2 ring-offset-[var(--smriti-surface)]'
                  : 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)]'
              }`}
            >
              <Mic size={20} strokeWidth={2.2} />
            </button>
          )}

          {/* Right Tabs */}
          <div className="flex items-center gap-1">
            {navRight.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onSelectTab(tab.id)}
                  aria-label={tab.ariaLabel || tab.label}
                  title={tab.title || tab.label}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-micro cursor-pointer active:scale-95 ${
                    isActive
                      ? 'bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] shadow-xs'
                      : 'text-[var(--smriti-ink-muted)] hover:text-[var(--smriti-ink)] hover:bg-[var(--smriti-surface-subtle)]'
                  }`}
                >
                  <Icon size={19} strokeWidth={isActive ? 2.25 : 1.75} />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </nav>
    </>
  );
};
