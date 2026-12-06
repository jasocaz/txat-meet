'use client';

import React from 'react';
import styles from '@/styles/LivingGlass.module.css';
import { tokenizeWords, type GlassStreamItem } from '@/lib/livingGlassTurns';
import { languageShortName } from '@/lib/captionEcho';
import type { SelectedWordContext } from './WordBridgePopover';

export function CrystallizingStream({
  items,
  showOriginal,
  showSpeakerNames,
  selectedWord,
  onSelectWord,
  composerOpen,
  composerText,
  composerSending,
  onComposerTextChange,
  onComposerSubmit,
  onComposerClose,
  bottomLiftPx = 0,
}: {
  items: GlassStreamItem[];
  showOriginal: boolean;
  showSpeakerNames: boolean;
  selectedWord: SelectedWordContext | null;
  onSelectWord: (ctx: SelectedWordContext) => void;
  composerOpen: boolean;
  composerText: string;
  composerSending: boolean;
  onComposerTextChange: (value: string) => void;
  onComposerSubmit: () => void;
  onComposerClose: () => void;
  bottomLiftPx?: number;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (composerOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [composerOpen]);

  const handleWordClick = (
    event: React.MouseEvent<HTMLSpanElement>,
    word: string,
    item: GlassStreamItem,
  ) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    onSelectWord({
      word,
      translatedSentence: item.translation || item.source,
      sourceSentence: item.source,
      turnId: item.id,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
    });
  };

  return (
    <div
      className={styles.streamZone}
      style={bottomLiftPx > 0 ? { bottom: bottomLiftPx } : undefined}
      aria-live="polite"
    >
      {items.map((item) => {
        const isPinned = selectedWord?.turnId === item.id;
        const isEvaporating = item.phase === 'evaporating' && !isPinned;
        const isWhispering = item.phase === 'whispering' && !item.translation.trim();
        const isCrystallizing = item.phase === 'crystallizing';

        if (item.isEcho) {
          const translatedTokens = tokenizeWords(item.translation, item.echoTargetLanguage || item.language);
          const targetLabel = languageShortName(item.echoTargetLanguage || item.language);
          return (
            <div
              key={item.id}
              data-glass-turn
              data-glass-self-echo
              data-phase={item.phase}
              className={[
                styles.streamTurn,
                styles.selfMirrorTurn,
                isEvaporating ? styles.streamTurnEvaporating : '',
                isPinned ? styles.streamTurnPinned : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className={styles.selfMirrorMeta}>
                <span className={styles.selfMirrorLeft}>
                  <span className={styles.selfMirrorDot} />
                  <span>You · captured</span>
                </span>
                <span className={styles.selfMirrorLang}>→ {targetLabel}</span>
              </div>
              {item.source.trim() && (
                <div className={styles.selfMirrorHeard}>{item.source}</div>
              )}
              {item.translation.trim() ? (
                <div
                  lang={item.echoTargetLanguage || item.language}
                  className={[
                    styles.selfMirrorTranslated,
                    isCrystallizing ? styles.translationCrystallizing : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {translatedTokens.map((tok) => {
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
                        onClick={(e) => handleWordClick(e, tok.text, item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleWordClick(
                              e as unknown as React.MouseEvent<HTMLSpanElement>,
                              tok.text,
                              item,
                            );
                          }
                        }}
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.selfMirrorTranslated} style={{ opacity: 0.45 }}>
                  Translating to {targetLabel}…
                </div>
              )}
            </div>
          );
        }

        const tokens = tokenizeWords(item.translation, item.language);

        return (
          <div
            key={item.id}
            data-glass-turn
            data-phase={item.phase}
            className={[
              styles.streamTurn,
              isEvaporating ? styles.streamTurnEvaporating : '',
              isPinned ? styles.streamTurnPinned : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {(showSpeakerNames || item.kind === 'typed') && (
              <div className={styles.speakerTag}>
                {item.kind === 'typed' && <span aria-hidden="true">⌨</span>}
                <span>{item.isLocal ? 'You' : item.speakerName}</span>
              </div>
            )}

            {isWhispering ? (
              <div className={styles.whisperText}>{item.source}</div>
            ) : (
              <>
                <div
                  lang={item.language}
                  className={[
                    styles.translationLine,
                    isCrystallizing ? styles.translationCrystallizing : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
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
                        onClick={(e) => handleWordClick(e, tok.text, item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleWordClick(
                              e as unknown as React.MouseEvent<HTMLSpanElement>,
                              tok.text,
                              item,
                            );
                          }
                        }}
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                </div>
                {showOriginal && item.source.trim() && item.source.trim() !== item.translation.trim() && (
                  <div className={styles.sourceSubLine}>{item.source}</div>
                )}
              </>
            )}
          </div>
        );
      })}

      {composerOpen && (
        <form
          className={styles.composerForm}
          onSubmit={(e) => {
            e.preventDefault();
            onComposerSubmit();
          }}
        >
          <input
            ref={inputRef}
            type="text"
            className={styles.composerInput}
            placeholder="Type to translate…"
            value={composerText}
            onChange={(e) => onComposerTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onComposerClose();
              }
            }}
          />
          <button
            type="button"
            className={styles.composerClose}
            onClick={onComposerClose}
            aria-label="Close message input"
          >
            ✕
          </button>
          <button
            type="submit"
            className={styles.composerSend}
            disabled={!composerText.trim() || composerSending}
          >
            {composerSending ? '…' : 'Send'}
          </button>
        </form>
      )}
    </div>
  );
}
