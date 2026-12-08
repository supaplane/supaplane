import { StyleSheet, Text, View } from "react-native";

import type { PendingPermission, PermissionDecisionName } from "../permission-prompt.js";
import { colors, radius, spacing, typography } from "../theme.js";
import { Button } from "./Button.js";

export function PermissionPrompt({
  pending,
  disabled,
  onDecide,
}: {
  pending: PendingPermission;
  disabled: boolean;
  onDecide: (decision: PermissionDecisionName) => void;
}) {
  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>Needs a decision</Text>
      <Text style={styles.reason}>{pending.reason}</Text>
      {pending.choices.length === 0 ? (
        <Text style={styles.note}>This request has no choice the session can send.</Text>
      ) : (
        <View style={styles.actions}>
          {pending.choices.map((choice) => (
            <Button
              key={choice.decision}
              label={choice.label}
              disabled={disabled}
              variant={choiceVariant(choice.decision)}
              onPress={() => onDecide(choice.decision)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function choiceVariant(decision: PermissionDecisionName): "primary" | "secondary" | "danger" {
  if (decision === "deny") return "danger";
  if (decision === "always_allow") return "secondary";
  return "primary";
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceWarning,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.warning,
    gap: spacing.sm,
  },
  eyebrow: {
    ...typography.caption,
    color: colors.warning,
    textTransform: "uppercase",
    fontWeight: "600",
  },
  reason: { ...typography.body, color: colors.text },
  note: { ...typography.caption, color: colors.textMuted },
  actions: { gap: spacing.sm },
});
