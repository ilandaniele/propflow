import React from 'react';
import { Document, Image, Page, Text, View, StyleSheet, pdf } from '@react-pdf/renderer';
import type { StatementPdfData } from './statement-pdf-data';
import { formatDmy } from './format-date';
import { formatMoney } from './format-money';

export interface StatementPdfLabels {
  title: string;
  number: string;
  tenant: string;
  property: string;
  unit: string;
  period: string;
  issueDate: string;
  dueDate: string;
  charges: string;
  rent: string;
  additional: string;
  payments: string;
  noPayments: string;
  summary: string;
  previousBalance: string;
  overdue: string;
  upcoming: string;
  totalDue: string;
  asOf: string;
  footer: string;
}

const styles = StyleSheet.create({
  page: { fontFamily: 'Helvetica', fontSize: 10, padding: 40, color: '#1e293b' },
  header: { flexDirection: 'row', alignItems: 'center' },
  logo: { maxHeight: 40, maxWidth: 120, marginRight: 12, objectFit: 'contain' },
  org: { fontSize: 16, fontFamily: 'Helvetica-Bold', color: '#0f172a' },
  title: { fontSize: 13, fontFamily: 'Helvetica-Bold', marginTop: 4 },
  number: { fontSize: 10, color: '#64748b', marginTop: 2 },
  divider: { borderBottomWidth: 1, borderBottomColor: '#e2e8f0', marginVertical: 12 },
  section: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 12, marginBottom: 6 },
  row: { flexDirection: 'row', marginBottom: 4 },
  label: { width: 110, color: '#64748b' },
  value: { flex: 1 },
  lineDescription: { flex: 1 },
  lineDate: { width: 80 },
  lineAmount: { width: 80, textAlign: 'right' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  total: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, padding: 10, backgroundColor: '#f1f5f9' },
  totalValue: { fontSize: 13, fontFamily: 'Helvetica-Bold' },
  muted: { color: '#64748b' },
  footer: { position: 'absolute', bottom: 30, left: 40, right: 40, fontSize: 8, color: '#94a3b8', textAlign: 'center' },
});

function Row({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function SummaryRow({ label, amount }: { label: string; amount: number }) {
  return (
    <View style={styles.summaryRow}>
      <Text>{label}</Text>
      <Text>{formatMoney(amount)}</Text>
    </View>
  );
}

interface StatementDocumentProps {
  statement: StatementPdfData;
  labels: StatementPdfLabels;
  logoDataUrl: string | null;
}

function StatementDocument({ statement, labels, logoDataUrl }: StatementDocumentProps) {
  const accent = statement.accentColor ? { color: statement.accentColor } : {};
  return (
    <Document title={statement.number}>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- @react-pdf Image renders into a PDF and has no alt prop */}
          {logoDataUrl && <Image src={logoDataUrl} style={styles.logo} />}
          <Text style={[styles.org, accent]}>{statement.orgName}</Text>
        </View>
        <Text style={styles.title}>{labels.title}</Text>
        <Text style={styles.number}>{labels.number} {statement.number}</Text>
        <View style={styles.divider} />
        <Row label={labels.tenant} value={statement.tenantName} />
        <Row label={labels.property} value={statement.propertyName} />
        <Row label={labels.unit} value={statement.unitLabel} />
        <Row label={labels.period} value={statement.period} />
        <Row label={labels.issueDate} value={statement.issueDate ? formatDmy(statement.issueDate) : null} />
        <Row label={labels.dueDate} value={statement.dueDate ? formatDmy(statement.dueDate) : null} />

        <Text style={styles.section}>{labels.charges}</Text>
        {statement.lines.map((line, index) => (
          <View key={index} style={styles.row}>
            <Text style={styles.lineDescription}>{line.description ?? (line.isRent ? labels.rent : labels.additional)}</Text>
            <Text style={styles.lineDate}>{formatDmy(line.dueDate)}</Text>
            <Text style={styles.lineAmount}>{formatMoney(line.amount)}</Text>
          </View>
        ))}

        <Text style={styles.section}>{labels.payments}</Text>
        {statement.payments.length === 0 && <Text style={styles.muted}>{labels.noPayments}</Text>}
        {statement.payments.map((payment, index) => (
          <View key={index} style={styles.row}>
            <Text style={styles.lineDescription}>{payment.method}</Text>
            <Text style={styles.lineDate}>{formatDmy(payment.paidAt)}</Text>
            <Text style={styles.lineAmount}>{formatMoney(payment.amount)}</Text>
          </View>
        ))}

        <Text style={styles.section}>{labels.summary}</Text>
        <SummaryRow label={labels.previousBalance} amount={statement.previousBalance} />
        <SummaryRow label={labels.overdue} amount={statement.overdue} />
        <SummaryRow label={labels.upcoming} amount={statement.upcoming} />
        <Text style={[styles.muted, { fontSize: 8 }]}>{labels.asOf} {formatDmy(statement.asOf)}</Text>
        <View style={styles.total}>
          <Text>{labels.totalDue}</Text>
          <Text style={[styles.totalValue, accent]}>{formatMoney(statement.totalDue)}</Text>
        </View>
        <Text style={styles.footer} fixed>{labels.footer}</Text>
      </Page>
    </Document>
  );
}

export function renderStatementPdfBlob(statement: StatementPdfData, labels: StatementPdfLabels, logoDataUrl: string | null): Promise<Blob> {
  return pdf(<StatementDocument statement={statement} labels={labels} logoDataUrl={logoDataUrl} />).toBlob();
}
