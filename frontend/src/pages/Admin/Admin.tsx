import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Header from '../../components/layout/header/Header';
import { Tabs } from '../../components/ui/tabs';
import AdminInvoices from './AdminInvoices';
import AdminPending from './AdminPending';
import AdminIssuer from './AdminIssuer';
import AdminClients from './AdminClients';
import AdminReports from './AdminReports';
import './Admin.css';

const TABS = ['invoices', 'pending', 'issuer', 'clients', 'reports'] as const;
type AdminTab = (typeof TABS)[number];

/**
 * #70 — Administración (admin and superadmin only): invoices (search,
 * download, rectify, cancel), pending invoices, issuer data, the fiscal
 * data of each client and the bookings report (#68).
 */
export default function Admin() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: AdminTab = TABS.includes(raw as AdminTab) ? (raw as AdminTab) : 'invoices';

  return (
    <div className="admin">
      <Header title={t('admin.title')} subtitle={t('admin.subtitle')} />
      <Tabs
        ariaLabel={t('admin.title')}
        options={TABS.map((value) => ({ value, label: t(`admin.tabs.${value}`) }))}
        value={tab}
        onChange={(value) => setParams({ tab: value }, { replace: true })}
      />
      <div className="admin__content" role="tabpanel">
        {tab === 'invoices' && <AdminInvoices />}
        {tab === 'pending' && <AdminPending />}
        {tab === 'issuer' && <AdminIssuer />}
        {tab === 'clients' && <AdminClients />}
        {tab === 'reports' && <AdminReports />}
      </div>
    </div>
  );
}
