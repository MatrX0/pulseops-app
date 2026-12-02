import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CheckInterval, CreateMonitorInput, HttpMethod } from '@pulseops/shared';
import { spacing } from '@/theme';
import type { CreateMonitorResult } from '@/services/data-source';
import { haptic } from '@/utils/haptics';
import { BottomSheet, Button, SegmentedControl, Text, TextField } from './ui';

type FieldErrors = Partial<Record<keyof CreateMonitorInput, string>>;

const METHODS = [
  { value: 'GET', label: 'GET' },
  { value: 'POST', label: 'POST' },
  { value: 'HEAD', label: 'HEAD' },
] as const;
const INTERVALS = [
  { value: '30', label: '30s' },
  { value: '60', label: '1m' },
  { value: '300', label: '5m' },
] as const;
const RECOVERY = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
] as const;
const THRESHOLDS = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '5', label: '5' },
] as const;

export function AddMonitorSheet({
  visible,
  onClose,
  onCreate,
}: {
  visible: boolean;
  onClose: () => void;
  onCreate: (input: CreateMonitorInput) => Promise<CreateMonitorResult>;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [intervalSec, setIntervalSec] = useState<'30' | '60' | '300'>('60');
  const [threshold, setThreshold] = useState<'1' | '2' | '3' | '5'>('3');
  const [recovery, setRecovery] = useState<'1' | '2' | '3'>('2');
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setName('');
    setUrl('https://');
    setMethod('GET');
    setIntervalSec('60');
    setThreshold('3');
    setRecovery('2');
    setErrors({});
    setFormError(null);
  };

  const submit = async () => {
    setSaving(true);
    const result = await onCreate({
      name,
      url: url.trim(),
      method,
      intervalSec: Number(intervalSec) as CheckInterval,
      failureThreshold: Number(threshold),
      recoveryThreshold: Number(recovery),
    });
    setSaving(false);
    if (result.ok) {
      haptic.success();
      reset();
      onClose();
    } else {
      haptic.error();
      setErrors(result.fieldErrors);
      setFormError(result.formError ?? null);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add monitor"
      description="PulseOps probes the URL on a schedule and records status and response time."
      footer={<Button label="Start monitoring" icon="activity" fullWidth loading={saving} onPress={submit} />}
    >
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="Production Auth API"
        error={errors.name}
        returnKeyType="next"
      />
      <TextField
        label="URL"
        mono
        value={url}
        onChangeText={setUrl}
        placeholder="https://api.example.com/health"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        error={errors.url}
        hint="Private and loopback addresses are rejected."
      />
      <View style={styles.group}>
        <Text variant="small" weight="medium" tone="muted">
          Method
        </Text>
        <SegmentedControl mono options={METHODS} value={method} onChange={setMethod} accessibilityLabel="HTTP method" />
      </View>
      <View style={styles.group}>
        <Text variant="small" weight="medium" tone="muted">
          Check every
        </Text>
        <SegmentedControl mono options={INTERVALS} value={intervalSec} onChange={setIntervalSec} accessibilityLabel="Check interval" />
      </View>
      <View style={styles.group}>
        <Text variant="small" weight="medium" tone="muted">
          Alert after consecutive failures
        </Text>
        <SegmentedControl
          mono
          options={THRESHOLDS}
          value={threshold}
          onChange={setThreshold}
          accessibilityLabel="Failure threshold"
        />
        <Text variant="caption" tone="faint">
          A single failed check only marks the monitor DEGRADED. You get a critical alert once this many checks fail in a row.
        </Text>
      </View>
      <View style={styles.group}>
        <Text variant="small" weight="medium" tone="muted">
          Resolve after consecutive successes
        </Text>
        <SegmentedControl mono options={RECOVERY} value={recovery} onChange={setRecovery} accessibilityLabel="Recovery threshold" />
      </View>
      {formError === null ? null : (
        <Text variant="small" tone="down" accessibilityLiveRegion="polite">
          {formError}
        </Text>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
});
