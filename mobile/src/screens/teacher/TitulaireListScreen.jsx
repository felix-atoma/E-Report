import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator, FlatList, RefreshControl,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import { classesService } from '../../services/classesService';
import { reportsService } from '../../services/reportsService';
import { fontSize, fontWeight, radius, spacing } from '../../theme';

const TERMS = [
  { n: 1, label: 'T1' },
  { n: 2, label: 'T2' },
  { n: 3, label: 'T3' },
];

const CONDUCT_COLORS = {
  TRES_BIEN: '#10b981',
  BIEN:      '#3b82f6',
  ASSEZ_BIEN: '#0891b2',
  PASSABLE:  '#f59e0b',
  MEDIOCRE:  '#ef4444',
  MAUVAISE:  '#7f1d1d',
};
const CONDUCT_LABELS = {
  TRES_BIEN: 'Très bien / Excellente',
  BIEN: 'Bien',
  ASSEZ_BIEN: 'Assez bien',
  PASSABLE: 'Passable',
  MEDIOCRE: 'Médiocre',
  MAUVAISE: 'Mauvaise',
};

function currentAcademicYear() {
  const m = new Date().getMonth();
  const y = new Date().getFullYear();
  return m >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

export default function TitulaireListScreen({ route, navigation }) {
  const { classId, className } = route.params;
  const { colors } = useTheme();
  const [termNum, setTermNum]   = useState(1);
  const [students, setStudents] = useState([]);
  const [reportMap, setReportMap] = useState({});  // studentId → report
  const [search, setSearch] = useState('');
  const [observationFilter, setObservationFilter] = useState('all');
  const [loading, setLoading]   = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const academicYear = currentAcademicYear();

  const load = useCallback(async () => {
    try {
      const [classRes, reportsRes] = await Promise.all([
        classesService.getById(classId),
        reportsService.getAll({ classId, academicYear, termNumber: termNum }),
      ]);
      setStudents(classRes.data.data?.students ?? []);
      const map = {};
      (reportsRes.data.data ?? []).forEach((r) => { map[r.studentId] = r; });
      setReportMap(map);
    } catch { /* silent */ }
    finally { setLoading(false); setRefreshing(false); }
  }, [classId, termNum, academicYear]);

  useFocusEffect(load);

  const filled = students.filter((s) => reportMap[s.id]?.conductRating).length;
  const visibleStudents = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('fr');
    return students.filter((student) => {
      const report = reportMap[student.id];
      const comment = report?.teacherComment ?? '';
      const name = student.user?.name ?? student.admissionNumber ?? '';
      if (needle) {
        const searchable = [name, student.admissionNumber, comment].filter(Boolean).join(' ').toLocaleLowerCase('fr');
        if (!searchable.includes(needle)) return false;
      }
      if (observationFilter === 'missing' && comment.trim()) return false;
      if (observationFilter === 'complete' && !comment.trim()) return false;
      return true;
    });
  }, [students, reportMap, search, observationFilter]);

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.bgSubtle }]}>
      {/* Term selector */}
      <View style={[styles.termBar, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        {TERMS.map((t) => (
          <TouchableOpacity key={t.n} onPress={() => setTermNum(t.n)}
            style={[styles.termBtn, {
              backgroundColor: termNum === t.n ? colors.primary : colors.bgMuted,
              borderColor: termNum === t.n ? colors.primary : colors.border,
            }]}>
            <Text style={[styles.termBtnText, { color: termNum === t.n ? '#fff' : colors.textMuted }]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
        <Text style={[styles.progress, { color: colors.textMuted }]}>
          {filled}/{students.length} remplis
        </Text>
      </View>

      <View style={[styles.filterBar, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Rechercher un élève ou une observation..."
          placeholderTextColor={colors.textMuted}
          style={[styles.searchInput, { borderColor: colors.border, color: colors.text, backgroundColor: colors.bgSubtle }]}
        />
        <View style={styles.filterRow}>
          {[
            { value: 'all', label: 'Tous' },
            { value: 'missing', label: 'À compléter' },
            { value: 'complete', label: 'Renseignées' },
          ].map((option) => (
            <TouchableOpacity
              key={option.value}
              onPress={() => setObservationFilter(option.value)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: observationFilter === option.value ? colors.primary : colors.bgMuted,
                  borderColor: observationFilter === option.value ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={[styles.filterChipText, { color: observationFilter === option.value ? '#fff' : colors.textMuted }]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={[styles.resultCount, { color: colors.textMuted }]}>
          {visibleStudents.length}/{students.length} élève(s)
        </Text>
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
      ) : (
        <FlatList
          data={visibleStudents}
          keyExtractor={(s) => s.id}
          refreshControl={
            <RefreshControl refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); load(); }}
              tintColor={colors.primary} />
          }
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.textMuted }]}>Aucun élève dans cette classe.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const report = reportMap[item.id];
            const conduct = report?.conductRating;
            const conductColor = CONDUCT_COLORS[conduct] ?? colors.border;
            const hasData = !!(conduct || report?.teacherComment || report?.attendanceDays);

            return (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => navigation.navigate('TitulaireStudent', {
                  studentId: item.id,
                  studentName: item.user?.name ?? item.admissionNumber,
                  reportId: report?.id ?? null,
                  classId,
                  academicYear,
                  termNumber: termNum,
                })}
                style={[styles.card, { backgroundColor: colors.bg }]}
              >
                <View style={[styles.conductBar, { backgroundColor: conductColor }]} />
                <View style={[styles.avatar, { backgroundColor: conductColor + '20' }]}>
                  <Text style={[styles.avatarText, { color: conductColor }]}>
                    {(item.user?.name ?? item.admissionNumber ?? '?')[0].toUpperCase()}
                  </Text>
                </View>
                <View style={styles.studentInfo}>
                  <Text style={[styles.studentName, { color: colors.text }]}>
                    {item.user?.name ?? item.admissionNumber}
                  </Text>
                  <Text style={[styles.studentMeta, { color: colors.textMuted }]}>
                    N° {item.admissionNumber}
                  </Text>
                  {!!report?.teacherComment && (
                    <Text numberOfLines={1} style={[styles.observationPreview, { color: colors.textMuted }]}>
                      {report.teacherComment}
                    </Text>
                  )}
                </View>
                <View style={styles.statusCol}>
                  {hasData ? (
                    <View style={[styles.statusBadge, { backgroundColor: conductColor + '20' }]}>
                      <Text style={[styles.statusText, { color: conductColor }]}>
                        {CONDUCT_LABELS[conduct] ?? conduct ?? 'Partiel'}
                      </Text>
                    </View>
                  ) : (
                    <Text style={[styles.empty2, { color: colors.textMuted }]}>—</Text>
                  )}
                  <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  termBar: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    padding: spacing.md, borderBottomWidth: 1,
  },
  filterBar: {
    gap: spacing.sm,
    padding: spacing.md,
    borderBottomWidth: 1,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.sm,
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  filterChip: {
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  filterChipText: { fontSize: fontSize.xs, fontWeight: fontWeight.semibold },
  resultCount: { fontSize: fontSize.xs },
  termBtn: {
    paddingVertical: spacing.xs + 2, paddingHorizontal: spacing.md,
    borderRadius: radius.full, borderWidth: 1.5,
  },
  termBtnText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  progress: { marginLeft: 'auto', fontSize: fontSize.xs },
  list: { padding: spacing.lg },
  card: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: radius.lg, marginBottom: spacing.sm,
    overflow: 'hidden', gap: spacing.md, paddingRight: spacing.md,
  },
  conductBar: { width: 4, alignSelf: 'stretch' },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginLeft: 0 },
  avatarText: { fontWeight: fontWeight.bold, fontSize: fontSize.sm },
  studentInfo: { flex: 1, paddingVertical: spacing.md },
  studentName: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  studentMeta: { fontSize: fontSize.xs, marginTop: 2 },
  observationPreview: { fontSize: fontSize.xs, marginTop: 3 },
  statusCol: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  statusBadge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
  statusText: { fontSize: fontSize.xs, fontWeight: fontWeight.semibold },
  empty: { padding: spacing.xl, alignItems: 'center' },
  empty2: { fontSize: fontSize.sm },
  emptyText: { fontSize: fontSize.sm, textAlign: 'center' },
});
