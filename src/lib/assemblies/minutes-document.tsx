/**
 * Assembly minutes PDF — browser only, imported on demand like contracts/pdf-document.tsx.
 */

import React from 'react';
import { Document, Page, Text, View, StyleSheet, pdf } from '@react-pdf/renderer';
import { formatDateTime } from '@/lib/format-date';
import type { MinutesSource } from './summary';
import { VOTE_CHOICES, formatWeight } from './tally';
import type { VoteChoice } from './tally';

export type MinutesLabels = {
  title: string;
  property: string;
  scheduledAt: string;
  closedAt: string;
  meetingUrl: string;
  quorum: string;
  quorumReached: string;
  quorumNotReached: string;
  attendance: string;
  unit: string;
  weight: string;
  present: string;
  absent: string;
  agenda: string;
  approved: string;
  rejected: string;
  unitsVoted: string;
  choices: Record<VoteChoice, string>;
};

const styles = StyleSheet.create({
  page:    { fontFamily: 'Helvetica', fontSize: 10, padding: 48, color: '#1e293b' },
  title:   { fontSize: 16, fontFamily: 'Helvetica-Bold', marginBottom: 12 },
  heading: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginTop: 16, marginBottom: 6 },
  row:     { flexDirection: 'row', marginBottom: 4 },
  label:   { width: 120, fontFamily: 'Helvetica-Bold' },
  value:   { flex: 1 },
  tr:      { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#e2e8f0', paddingVertical: 4 },
  th:      { fontFamily: 'Helvetica-Bold' },
  wide:    { flex: 3, paddingRight: 6 },
  narrow:  { flex: 1 },
  item:    { marginBottom: 10 },
});

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function MinutesDocument({ source, labels }: { source: MinutesSource; labels: MinutesLabels }) {
  const quorumStatus = source.quorum.reached ? labels.quorumReached : labels.quorumNotReached;
  return (
    <Document title={`${labels.title} - ${source.title}`}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>{`${labels.title}: ${source.title}`}</Text>
        <Row label={labels.property} value={source.propertyName} />
        <Row label={labels.scheduledAt} value={formatDateTime(source.scheduledAt)} />
        {source.closedAt && <Row label={labels.closedAt} value={formatDateTime(source.closedAt)} />}
        {source.meetingUrl && <Row label={labels.meetingUrl} value={source.meetingUrl} />}
        <Row
          label={labels.quorum}
          value={`${source.quorum.percent}% / ${source.quorumPercent}% (${formatWeight(source.attendedWeight)} / ${formatWeight(source.totalWeight)}) - ${quorumStatus}`}
        />

        <Text style={styles.heading}>{labels.attendance}</Text>
        <View style={[styles.tr, styles.th]}>
          <Text style={styles.wide}>{labels.unit}</Text>
          <Text style={styles.narrow}>{labels.weight}</Text>
          <Text style={styles.narrow}>{labels.present}</Text>
        </View>
        {source.units.map((unit) => (
          <View key={unit.label} style={styles.tr} wrap={false}>
            <Text style={styles.wide}>{unit.label}</Text>
            <Text style={styles.narrow}>{formatWeight(unit.weight)}</Text>
            <Text style={styles.narrow}>{unit.present ? labels.present : labels.absent}</Text>
          </View>
        ))}

        <Text style={styles.heading}>{labels.agenda}</Text>
        {source.agenda.map((item, index) => (
          <View key={index} style={styles.item} wrap={false}>
            <Text style={styles.th}>{`${index + 1}. ${item.title} - ${item.tally.approved ? labels.approved : labels.rejected}`}</Text>
            {VOTE_CHOICES.map((choice) => (
              <Text key={choice}>
                {`${labels.choices[choice]}: ${formatWeight(item.tally.weights[choice])} (${item.tally.percents[choice]}%)`}
              </Text>
            ))}
            <Text>{`${labels.unitsVoted}: ${item.tally.unitsVoted}`}</Text>
          </View>
        ))}
      </Page>
    </Document>
  );
}

export async function renderMinutesPdfBlob(source: MinutesSource, labels: MinutesLabels): Promise<Blob> {
  return pdf(<MinutesDocument source={source} labels={labels} />).toBlob();
}
