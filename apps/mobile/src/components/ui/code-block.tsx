import { memo, useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import { Text } from './text';

type TokenKind = 'key' | 'string' | 'literal' | 'punct';
interface Token {
  text: string;
  kind: TokenKind;
}

const TOKEN_RE =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function tokenize(json: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const match of json.matchAll(TOKEN_RE)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ text: json.slice(last, index), kind: 'punct' });
    const [whole, str, colon, literal, num] = match;
    if (str !== undefined) {
      tokens.push({ text: str, kind: colon !== undefined ? 'key' : 'string' });
      if (colon !== undefined) tokens.push({ text: colon, kind: 'punct' });
    } else if (literal !== undefined || num !== undefined) {
      tokens.push({ text: whole, kind: 'literal' });
    }
    last = index + whole.length;
  }
  if (last < json.length) tokens.push({ text: json.slice(last), kind: 'punct' });
  return tokens;
}

/** Read-only, syntax-coloured JSON. Long lines scroll horizontally instead of wrapping. */
export const CodeBlock = memo(function CodeBlock({ value, maxHeight }: { value: unknown; maxHeight?: number }) {
  const theme = useTheme();
  const tokens = useMemo(() => tokenize(JSON.stringify(value, null, 2) ?? 'undefined'), [value]);
  const colors: Record<TokenKind, string> = {
    key: theme.colors.codeKey,
    string: theme.colors.codeString,
    literal: theme.colors.codeLiteral,
    punct: theme.colors.textFaint,
  };

  return (
    <View
      style={[
        styles.frame,
        { backgroundColor: theme.colors.bg, borderColor: theme.colors.hairline },
        maxHeight === undefined ? null : { maxHeight },
      ]}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.content}>
        <Text mono variant="small" selectable>
          {tokens.map((t, i) => (
            <Text key={i} mono variant="small" color={colors[t.kind]}>
              {t.text}
            </Text>
          ))}
        </Text>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    borderWidth: hairlineWidth,
    borderRadius: radii.token,
    overflow: 'hidden',
  },
  content: { padding: spacing.md },
});
