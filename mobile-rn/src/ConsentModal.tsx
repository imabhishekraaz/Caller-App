import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

interface ConsentModalProps {
  visible: boolean;
  onAcknowledge: () => void;
}

export const ONE_TIME_CONSENT_SCRIPT =
  'This call may be recorded for quality purposes.';

export function ConsentModal({ visible, onAcknowledge }: ConsentModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>One-Time Call Recording Disclosure</Text>
          <Text style={styles.body}>
            Before dialing leads from LeadLine, read this required notice to the
            client at the start of recorded calls:
          </Text>
          <View style={styles.scriptBox}>
            <Text style={styles.scriptText}>"{ONE_TIME_CONSENT_SCRIPT}"</Text>
          </View>
          <Text style={styles.note}>
            LeadLine only links recordings for calls initiated inside this app.
            Personal calls are never scanned or uploaded.
          </Text>
          <Pressable style={styles.button} onPress={onAcknowledge}>
            <Text style={styles.buttonText}>I Understand & Agree</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 8,
  },
  body: {
    fontSize: 14,
    color: '#475569',
    lineHeight: 20,
    marginBottom: 12,
  },
  scriptBox: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 14,
    marginBottom: 12,
  },
  scriptText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0f172a',
  },
  note: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 16,
  },
  button: {
    backgroundColor: '#0f172a',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 14,
  },
});
