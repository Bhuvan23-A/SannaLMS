'use client';
import { useState, useEffect } from 'react';
import Topbar from "@/components/Topbar";
import { fetchApi } from "@/lib/api";
import { useColleges } from "@/hooks/useColleges";

export default function AcademicSessionsPage() {
  const [sessions, setSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<any | null>(null);

  const { isSuperAdmin, activeColleges, collegeNameByTenant } = useColleges();
  const [collegeFilter, setCollegeFilter] = useState('');

  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [setCurrent, setSetCurrent] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  // Super admin picks the target college so the session lives under that
  // college's tenant (not 'master').
  const [createCollegeId, setCreateCollegeId] = useState('');
  const selectedCollege = activeColleges.find((c: any) => c.id === createCollegeId);

  const load = async () => {
    try {
      setLoading(true);
      const data = await fetchApi('/api/v1/academic-sessions');
      setSessions(Array.isArray(data) ? data : []);
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openCreateModal = () => {
    setEditingSession(null);
    setName('');
    setStartDate('');
    setEndDate('');
    setSetCurrent(true);
    setCreateCollegeId(collegeFilter);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (s: any) => {
    setEditingSession(s);
    setName(s.name || '');
    setStartDate(s.start_date ? new Date(s.start_date).toISOString().slice(0, 10) : '');
    setEndDate(s.end_date ? new Date(s.end_date).toISOString().slice(0, 10) : '');
    setSetCurrent(Boolean(s.is_current));
    setCreateCollegeId('');
    setFormError('');
    setModalOpen(true);
  };

  const saveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setFormError('');
    if (startDate && endDate && new Date(startDate) >= new Date(endDate)) {
      setFormError('Session End Date must be after the Start Date.');
      setCreating(false);
      return;
    }
    try {
      if (editingSession) {
        await fetchApi(`/api/v1/academic-sessions/${editingSession.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            ...(startDate ? { start_date: startDate } : {}),
            ...(endDate ? { end_date: endDate } : {}),
          }),
        });
      } else {
        await fetchApi('/api/v1/academic-sessions', {
          method: 'POST',
          body: JSON.stringify({
            name,
            start_date: startDate || undefined,
            end_date: endDate || undefined,
            is_current: setCurrent,
            tenant_id: selectedCollege?.tenant_id,
          }),
        });
      }
      setModalOpen(false);
      setEditingSession(null);
      setName(''); setStartDate(''); setEndDate(''); setSetCurrent(true); setCreateCollegeId('');
      load();
    } catch (err: any) {
      setFormError(err.message);
    } finally {
      setCreating(false);
    }
  };

  const activate = async (id: string) => {
    try {
      await fetchApi(`/api/v1/academic-sessions/${id}/activate`, { method: 'POST' });
      load();
    } catch (err: any) { alert(err.message); }
  };

  const close = async (id: string) => {
    try {
      await fetchApi(`/api/v1/academic-sessions/${id}/close`, { method: 'POST' });
      load();
    } catch (err: any) { alert(err.message); }
  };

  const remove = async (id: string) => {
    if (!confirm('Delete this academic session?')) return;
    try {
      await fetchApi(`/api/v1/academic-sessions/${id}`, { method: 'DELETE' });
      load();
    } catch (err: any) { alert(err.message); }
  };

  return (
    <div className="animate-fade-in">
      <Topbar title="Academic Sessions" />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', gap: '16px', flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0 }}>Academic Sessions & Terms</h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '13px', margin: '4px 0 0 0' }}>
            Operational academic years (e.g. <strong>2026–2027</strong>) or training cohorts. Exactly one session is <strong>current per college/tenant</strong>.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {isSuperAdmin && activeColleges.length > 0 && (
            <select className="input-field" style={{ maxWidth: '240px' }} value={collegeFilter} onChange={e => setCollegeFilter(e.target.value)}>
              <option value="">All colleges</option>
              {activeColleges.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <button className="btn-primary" onClick={openCreateModal}>+ Add Session</button>
        </div>
      </div>

      {error && (
        <div className="glass-panel" style={{ padding: '15px', color: 'var(--danger-color)', border: '1px solid var(--danger-color)', marginBottom: '20px' }}>
          <strong>Error:</strong> {error}
        </div>
      )}

      <div className="glass-panel" style={{ overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ background: 'rgba(0,0,0,0.2)' }}>
              <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>Name</th>
              {isSuperAdmin && <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>College</th>}
              <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>Status</th>
              <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>Starts</th>
              <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>Ends</th>
              <th style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)', textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} style={{ padding: '20px', textAlign: 'center' }}>Loading...</td></tr>
            ) : sessions.length === 0 ? (
              <tr><td colSpan={6} style={{ padding: '20px', textAlign: 'center' }}>No academic sessions yet. Create the running year (e.g. 2026-27).</td></tr>
            ) : (
              sessions.filter((s: any) => {
                if (!collegeFilter) return true;
                const col = activeColleges.find((x: any) => x.id === collegeFilter);
                return col ? s.tenant_id === col.tenant_id : true;
              }).map((s) => (
                <tr key={s.id} className="table-row" style={{ transition: 'background 0.2s ease' }}>
                  <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>
                    {s.name} {s.is_current && <span style={{ marginLeft: '8px', padding: '3px 8px', borderRadius: '10px', fontSize: '11px', background: 'rgba(0,200,100,0.15)', color: '#4ade80' }}>CURRENT</span>}
                  </td>
                  {isSuperAdmin && (
                    <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>{collegeNameByTenant(s.tenant_id) || '—'}</td>
                  )}
                  <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)' }}>
                    <span style={{ padding: '4px 8px', borderRadius: '12px', fontSize: '12px',
                      background: s.status === 'ACTIVE' ? 'var(--success-color)' : s.status === 'CLOSED' ? 'rgba(255,255,255,0.1)' : 'rgba(250,204,21,0.15)' }}>
                      {s.status}
                    </span>
                  </td>
                  <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)' }}>{s.start_date ? new Date(s.start_date).toLocaleDateString() : '—'}</td>
                  <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)', color: 'var(--text-secondary)' }}>{s.end_date ? new Date(s.end_date).toLocaleDateString() : '—'}</td>
                  <td style={{ padding: '15px 20px', borderBottom: '1px solid var(--panel-border)', textAlign: 'right' }}>
                    {s.status !== 'ACTIVE' && (
                      <button className="btn-primary" style={{ padding: '4px 10px', fontSize: '12px', marginRight: '6px' }} onClick={() => activate(s.id)}>Activate</button>
                    )}
                    {s.status === 'ACTIVE' && (
                      <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '12px', marginRight: '6px' }} onClick={() => close(s.id)}>Close</button>
                    )}
                    <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: '12px', marginRight: '6px' }} onClick={() => openEditModal(s)}>Edit</button>
                    <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '12px', color: 'var(--danger-color)', borderColor: 'var(--danger-color)' }} onClick={() => remove(s.id)}>Delete</button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', overflowY: 'auto', padding: '20px', zIndex: 1000 }}>
          <form onSubmit={saveSession} className="glass-panel animate-fade-in" style={{ width: '440px', padding: '30px', margin: 'auto', maxHeight: 'calc(100vh - 40px)', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '20px' }}>{editingSession ? 'Edit Academic Session' : 'Add Academic Session'}</h2>
            {formError && (
              <div style={{ padding: '10px', background: 'rgba(239,68,68,0.2)', color: 'var(--danger-color)', borderRadius: '8px', marginBottom: '15px', fontSize: '14px' }}>{formError}</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {isSuperAdmin && !editingSession && (
                <div>
                  <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: 'var(--text-secondary)' }}>College *</label>
                  <select required className="input-field" value={createCollegeId} onChange={e => setCreateCollegeId(e.target.value)}>
                    <option value="">Select college…</option>
                    {activeColleges.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: 'var(--text-secondary)' }}>Session Name *</label>
                <input required className="input-field" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. 2026-27" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: 'var(--text-secondary)' }}>Start Date</label>
                  <input type="date" className="input-field" value={startDate} onChange={e => setStartDate(e.target.value)} />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: 'var(--text-secondary)' }}>End Date</label>
                  <input type="date" className="input-field" value={endDate} onChange={e => setEndDate(e.target.value)} />
                </div>
              </div>
              {!editingSession && (
                <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={setCurrent} onChange={e => setSetCurrent(e.target.checked)} />
                  Set as the current (active) session
                </label>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button type="button" className="btn-secondary" onClick={() => { setModalOpen(false); setEditingSession(null); }}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={creating}>
                  {creating ? (editingSession ? 'Saving...' : 'Creating...') : (editingSession ? 'Save Changes' : 'Add Session')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
