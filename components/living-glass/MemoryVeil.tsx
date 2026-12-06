'use client';

import React from 'react';
import styles from '@/styles/LivingGlass.module.css';
import { tokenizeWords, type GlassStreamItem } from '@/lib/livingGlassTurns';
import { languageShortName } from '@/lib/captionEcho';
import type { SelectedWordContext } from './WordBridgePopover';

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function MemoryVeil({
  items,
  selectedWord,
  onSelectWord,
  onClose,
}: {
  items: GlassStreamItem[];
  selectedWord: SelectedWordContext | null;
  onSelectWord: (ctx: SelectedWordContext) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = React.useState(false);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length]);

  const handleCopyAll = () => {
    const lines = items.map((item) => {
      const who = item.isLocal ? 'You' : item.speakerName;
      const body = item.translation || item.source;
      const orig =
        item.source && item.translation && item.source.trim() !== item.translation.trim()
          ? ` (${item.source.trim()})`
          : '';
      return `[${formatTime(item.startedAt)}] ${who}: ${body}${orig}`;
    });
    navigator.clipboard
      ?.writeText(lines.join('\n'))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => void 0);
  };

  return (
    <div className={styles.veilOverlay} role="dialog" aria-label="Conversation memory">
      <div className={styles.veilHeader}>
        <div className={styles.veilTitle}>
          <span>Memory Veil</span>
          <span className={styles.veilCount}>
            {items.length} {items.length === 1 ? 'turn' : 'turns'}
            <span className={styles.desktopOnlyText}> · tap any word to bridge</span>
          </span>
        </div>
        <div className={styles.veilActions}>
          {items.length > 0 && (
            <button type="button" className={styles.glassPill} onClick={handleCopyAll}>
              {copied ? (
                'Copied ✓'
              ) : (
                <>
                  Copy<span className={styles.desktopOnlyText}> transcript</span>
                </>
              )}
            </button>
          )}
          <button type="button" className={styles.glassPill} onClick={onClose}>
            Done
          </button>
        </div>
      </div>

      <div ref={bodyRef} className={styles.veilBody}>
        {items.length === 0 ? (
          <div className={styles.veilEmpty}>
            Spoken and typed turns appear here as a shared bilingual memory. Tap any word to bridge
            nuance.
          </div>
        ) : (
          items.map((item) => {
            const primary = item.translation || item.source;
            const tokens = tokenizeWords(primary, item.language);
            return (
              <div
                key={item.id}
                className={`${styles.veilCard} ${item.isLocal ? styles.veilCardLocal : ''}`}
              >
                <div className={styles.veilCardMeta}>
                  <span>
                    {item.kind === 'typed' ? '⌨ ' : ''}
                    {item.isLocal ? 'You' : item.speakerName}
                    {item.isEcho && item.echoTargetLanguage
                      ? ` · captured → ${languageShortName(item.echoTargetLanguage)}`
                      : ''}
                  </span>
                  <span>{formatTime(item.startedAt)}</span>
                </div>
                {item.isEcho ? (
                  <>
                    {item.source.trim() && (
                      <div className={styles.veilTranslation}>{item.source}</div>
                    )}
                    {item.translation.trim() && (
                      <div
                        className={styles.veilSource}
                        lang={item.echoTargetLanguage || item.language}
                      >
                        {tokens.map((tok) => {
                          if (!tok.isWord) {
                            return <React.Fragment key={tok.index}>{tok.text}</React.Fragment>;
                          }
                          const active =
                            selectedWord?.turnId === item.id && selectedWord.word === tok.text;
                          return (
                            <span
                              key={tok.index}
                              role="button"
                              tabIndex={0}
                              className={`${styles.wordToken} ${active ? styles.wordTokenActive : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                onSelectWord({
                                  word: tok.text,
                                  translatedSentence: item.translation,
                                  sourceSentence: item.source,
                                  turnId: item.id,
                                  anchorRect: {
                                    top: rect.top,
                                    left: rect.left,
                                    width: rect.width,
                                    height: rect.height,
                                  },
                                });
                              }}
                            >
                              {tok.text}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className={styles.veilTranslation} lang={item.language}>
                      {tokens.map((tok) => {
                        if (!tok.isWord) {
                          return <React.Fragment key={tok.index}>{tok.text}</React.Fragment>;
                        }
                        const active =
                          selectedWord?.turnId === item.id && selectedWord.word === tok.text;
                        return (
                          <span
                            key={tok.index}
                            role="button"
                            tabIndex={0}
                            className={`${styles.wordToken} ${active ? styles.wordTokenActive : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              onSelectWord({
                                word: tok.text,
                                translatedSentence: primary,
                                sourceSentence: item.source,
                                turnId: item.id,
                                anchorRect: {
                                  top: rect.top,
                                  left: rect.left,
                                  width: rect.width,
                                  height: rect.height,
                                },
                              });
                            }}
                          >
                            {tok.text}
                          </span>
                        );
                      })}
                    </div>
                    {item.source.trim() && item.translation.trim() && item.source.trim() !== item.translation.trim() && (
                      <div className={styles.veilSource}>{item.source}</div>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
