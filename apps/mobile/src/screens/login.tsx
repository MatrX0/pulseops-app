import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { Button, Card, Icon, Text, TextField } from '@/components/ui';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { useSession } from '@/services/session';
import { hairlineWidth, spacing, useTheme } from '@/theme';
import { haptic } from '@/utils/haptics';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function PulseMark() {
  const theme = useTheme();
  return (
    <Svg width={44} height={28} viewBox="0 0 44 28">
      <Polyline
        points="0,16 10,16 14,6 19,24 24,10 27,16 44,16"
        fill="none"
        stroke={theme.colors.accent}
        strokeWidth={2.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function LoginScreen() {
  const theme = useTheme();
  const insets = useScreenInsets();
  const { enterDemo, signIn, register, notice, apiUrl } = useSession();
  const [intent, setIntent] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const submit = async () => {
    const next: typeof errors = {};
    if (!EMAIL_RE.test(email.trim())) next.email = 'Enter the email you use for PulseOps';
    if (password.length < 8) {
      next.password = intent === 'register' ? 'Use at least 8 characters' : 'Passwords are at least 8 characters';
    }
    setErrors(next);
    setFormError(null);
    if (next.email !== undefined || next.password !== undefined) return;

    setSigningIn(true);
    const result = await (intent === 'register' ? register : signIn)(email.trim(), password);
    setSigningIn(false);
    if (!result.ok) {
      haptic.error();
      setFormError(result.message);
    }
  };

  const startDemo = () => {
    haptic.success();
    enterDemo();
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.paddingTop + spacing.xxxl, paddingBottom: insets.paddingBottom },
        ]}
      >
        <View style={styles.brand}>
          <PulseMark />
          <Text variant="display" weight="semibold" accessibilityRole="header">
            PulseOps
          </Text>
          <Text variant="body" tone="muted" style={styles.tagline}>
            Uptime, response times and incidents for your APIs. Get paged when something breaks, not when the network
            blinks.
          </Text>
        </View>

        <Card style={styles.demo}>
          <View style={styles.demoHead}>
            <View style={[styles.demoIcon, { backgroundColor: theme.tint('accent') }]}>
              <Icon name="play" size={16} tone="accent" />
            </View>
            <View style={styles.flex}>
              <Text variant="body" weight="semibold">
                Try it with sample data
              </Text>
              <Text variant="small" tone="muted">
                Eight monitors with a week of history, live checks and an outage you can trigger yourself. Nothing to
                install or configure.
              </Text>
            </View>
          </View>
          <Button label="Enter demo mode" fullWidth onPress={startDemo} />
        </Card>

        <View style={styles.divider}>
          <View style={[styles.rule, { backgroundColor: theme.colors.hairline }]} />
          <Text variant="caption" tone="faint">
            {intent === 'register' ? 'or create a workspace' : 'or sign in to your workspace'}
          </Text>
          <View style={[styles.rule, { backgroundColor: theme.colors.hairline }]} />
        </View>

        <View style={styles.form}>
          {notice === null ? null : (
            <View
              accessibilityLiveRegion="polite"
              style={[styles.formError, { backgroundColor: theme.tint('degraded'), borderColor: theme.colors.degraded }]}
            >
              <Icon name="clock" size={16} tone="degraded" />
              <Text variant="small" style={styles.flex}>
                {notice}
              </Text>
            </View>
          )}
          {apiUrl === null ? (
            <Text variant="small" tone="muted">
              This build isn&apos;t connected to a PulseOps server. Set <Text mono variant="small">EXPO_PUBLIC_API_URL</Text> to sign in.
            </Text>
          ) : (
            <Text mono variant="caption" tone="faint" numberOfLines={1}>
              {apiUrl}
            </Text>
          )}
          <TextField
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@company.com"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            error={errors.email}
          />
          <TextField
            label="Password"
            value={password}
            onChangeText={setPassword}
            placeholder="At least 8 characters"
            secureTextEntry
            autoComplete={intent === 'register' ? 'new-password' : 'password'}
            textContentType={intent === 'register' ? 'newPassword' : 'password'}
            error={errors.password}
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          {formError === null ? null : (
            <View
              accessibilityLiveRegion="polite"
              style={[styles.formError, { backgroundColor: theme.tint('down'), borderColor: theme.colors.down }]}
            >
              <Icon name="wifi-off" size={16} tone="down" />
              <Text variant="small" style={styles.flex}>
                {formError}
              </Text>
            </View>
          )}
          <Button
            label={intent === 'register' ? 'Create account' : 'Sign in'}
            variant="secondary"
            fullWidth
            loading={signingIn}
            onPress={submit}
          />
          <Pressable
            onPress={() => {
              setIntent((i) => (i === 'signin' ? 'register' : 'signin'));
              setErrors({});
              setFormError(null);
            }}
            accessibilityRole="button"
            hitSlop={8}
            style={styles.switch}
          >
            <Text variant="small" tone="muted">
              {intent === 'register' ? 'Already have an account? ' : 'New to PulseOps? '}
              <Text variant="small" weight="medium" tone="accent">
                {intent === 'register' ? 'Sign in' : 'Create an account'}
              </Text>
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, gap: spacing.xxl, width: '100%', maxWidth: 480, alignSelf: 'center' },
  brand: { gap: spacing.sm },
  tagline: { maxWidth: 360 },
  demo: { gap: spacing.lg },
  demoHead: { flexDirection: 'row', gap: spacing.md },
  demoIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rule: { flex: 1, height: hairlineWidth },
  form: { gap: spacing.lg },
  switch: { alignSelf: 'center', paddingVertical: spacing.xs },
  formError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: hairlineWidth,
    borderRadius: 8,
    padding: spacing.md,
  },
});
