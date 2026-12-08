import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { teacherCommentTemplatesFor } from '../../utils/reportCommentTemplates';
import { fontSize, fontWeight, radius, spacing } from '../../theme';
import { useTheme } from '../../context/ThemeContext';

export default function AppreciationTemplatePicker({ sex, average, onSelect, disabled }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const templates = teacherCommentTemplatesFor(sex, average);

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        disabled={disabled || !templates.phrases?.length}
        onPress={() => setOpen((value) => !value)}
        style={[styles.toggle, {
          borderColor: colors.border,
          backgroundColor: colors.bgSubtle,
          opacity: disabled || !templates.phrases?.length ? 0.55 : 1,
        }]}
      >
        <Text style={[styles.toggleText, { color: colors.primary }]}>
          Appréciations types
          <Text style={{ color: colors.textMuted }}>  {open ? '▲' : '▼'}</Text>
        </Text>
      </TouchableOpacity>

      {open && templates.phrases?.length > 0 && (
        <View style={[styles.panel, { borderColor: colors.border, backgroundColor: colors.bgSubtle }]}>
          <Text style={[styles.category, { color: colors.textMuted }]}>{templates.title}</Text>
          {templates.phrases.map((phrase) => (
            <TouchableOpacity
              key={phrase}
              style={[styles.item, { borderBottomColor: colors.border }]}
              onPress={() => {
                onSelect(phrase);
                setOpen(false);
              }}
            >
              <Text style={[styles.itemText, { color: colors.text }]}>{phrase}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { marginBottom: spacing.sm },
  toggle: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  toggleText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  panel: {
    marginTop: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  category: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.bold,
  },
  item: {
    borderBottomWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  itemText: { fontSize: fontSize.sm, lineHeight: 20 },
});
