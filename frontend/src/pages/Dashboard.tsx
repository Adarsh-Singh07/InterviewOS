import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import ReactMarkdown from 'react-markdown';
import Logo from '../components/Logo';
import BrandWatermark from '../components/BrandWatermark';
import ModePicker from '../components/ModePicker';
import ProfilePanel from '../components/ProfilePanel';
import DailyBriefCard from '../components/DailyBriefCard';
import Onboarding, { ONBOARDING_KEY } from '../components/Onboarding';
import ExportMenu from '../components/ExportMenu';
import { fetchModes, type Mode } from '../lib/modes';
import { loadLocalSettings } from '../lib/settings';

interface DocumentConfig {
  id: number;
  filename: string;
  file_type: string;
  parsed_data?: any;
  created_at: string;
}

interface SessionConfig {
  id: number;
  company: string;
  job_description: string;
  summary?: string;
  created_at: string;
  attached_documents: { id: number; filename: string; file_type: string }[];
}

interface MeetingNotes {
  summary?: string;
  key_points?: string[];
  decisions?: string[];
  action_items?: string[];
  risks?: ({ risk: string; owner?: string } | string)[];
  owners?: Record<string, string>;
  template?: string;
}

interface DossierCoverageRow {
  requirement: string;
  covered?: boolean | string;
  evidence?: string;
}

interface CompanyDossier {
  overview?: string;
  products?: string[] | string;
  tech_stack?: string[] | string;
  interview_focus?: string[] | string;
  jd_coverage?: DossierCoverageRow[];
  salary_notes?: string;
}

interface ResearchSource {
  title?: string;
  url: string;
}

interface CompanyResearch {
  company: string;
  brief: string;
  sources_label: string;
  dossier?: CompanyDossier;
  sources?: ResearchSource[];
}

export default function Dashboard() {
  const { token, logout, user } = useAuth();
  const navigate = useNavigate();

  // Navigation / Tabs
  const [activeTab, setActiveTab] = useState<'home' | 'sessions' | 'resumes' | 'documents'>('home');
  const [theme, setTheme] = useState<'dark' | 'light'>((localStorage.getItem('theme') as 'dark' | 'light') || 'dark');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [sessionCompany, setSessionCompany] = useState('');
  const [sessionJD, setSessionJD] = useState('');
  const [customInstructions, setCustomInstructions] = useState('');
  const [attachedDocs, setAttachedDocs] = useState<number[]>([]);

  // Resume Edit State
  const [selectedResume, setSelectedResume] = useState<any | null>(null);
  const [isResumeModalOpen, setIsResumeModalOpen] = useState(false);
  const [editResumeForm, setEditResumeForm] = useState({
    name: '',
    email: '',
    phone: '',
    skills: '',
    experience: '',
    projects: '',
    education: '',
    summary: ''
  });

  // Transcript & Summary State
  const [selectedSession, setSelectedSession] = useState<any | null>(null);
  const [isTranscriptModalOpen, setIsTranscriptModalOpen] = useState(false);
  const [sessionTranscript, setSessionTranscript] = useState<any[]>([]);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [summaryModel, setSummaryModel] = useState('gpt-5.4-mini');
  const [availableModels, setAvailableModels] = useState<any[]>([]);

  // Meeting Notes State
  const [sessionNotes, setSessionNotes] = useState<MeetingNotes | null>(null);
  const [isGeneratingNotes, setIsGeneratingNotes] = useState(false);
  const [notesError, setNotesError] = useState('');

  // Company Research State
  const [researchCompany, setResearchCompany] = useState('');
  const [researchResult, setResearchResult] = useState<CompanyResearch | null>(null);
  const [isResearching, setIsResearching] = useState(false);
  const [researchError, setResearchError] = useState('');

  // Phase-2 state: modes, search, notepad, notes template, onboarding.
  const { t } = useTranslation();
  const [modes, setModes] = useState<Mode[]>([]);
  const [selectedMode, setSelectedMode] = useState('technical-interview');
  const [sessionSearch, setSessionSearch] = useState('');
  const [serverSearchResults, setServerSearchResults] = useState<SessionConfig[] | null>(null);
  const [notepadDraft, setNotepadDraft] = useState('');
  const [notepadNote, setNotepadNote] = useState('');
  const [notesTemplate, setNotesTemplate] = useState('interview');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARDING_KEY);
    } catch {
      return false;
    }
  });

  // Data States
  const [documents, setDocuments] = useState<DocumentConfig[]>([]);
  const [sessions, setSessions] = useState<SessionConfig[]>([]);
  const [isUploading, setIsUploading] = useState(false);

  // Sync theme to localStorage
  useEffect(() => {
    localStorage.setItem('theme', theme);
  }, [theme]);

  // Fetch Data
  const fetchData = async () => {
    try {
      const headers = { 'Authorization': `Bearer ${token}` };
      
      const docRes = await fetch(`${API_BASE_URL}/api/v1/documents`, { headers });
      const docData = await docRes.json();
      if (Array.isArray(docData)) setDocuments(docData);

      const sessRes = await fetch(`${API_BASE_URL}/api/v1/sessions`, { headers });
      const sessData = await sessRes.json();
      if (Array.isArray(sessData)) setSessions(sessData);

      // Fetch models for summary dropdown
      const modelRes = await fetch(`${API_BASE_URL}/api/v1/stream/models`, { headers });
      const modelData = await modelRes.json();
      if (modelData.models && modelData.models.length > 0) {
        setAvailableModels(modelData.models);
        setSummaryModel(modelData.models[0].id);
      }
    } catch (e) {
      console.error('Failed to fetch dashboard data:', e);
    }
  };

  useEffect(() => {
    fetchData();
    setWebhookUrl(loadLocalSettings().webhook_url);
    void fetchModes(token).then(({ modes: list }) => setModes(list));
  }, [token]);

  // Try the backend search endpoint for the query; when it is absent
  // (404) the local filter below is used instead.
  useEffect(() => {
    const q = sessionSearch.trim();
    if (q.length < 2) {
      setServerSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      fetch(`${API_BASE_URL}/api/v1/sessions/search?q=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data)) setServerSearchResults(data);
        })
        .catch(() => { /* local filter stands */ });
    }, 400);
    return () => clearTimeout(timer);
  }, [sessionSearch, token]);

  const handleThemeToggle = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>, fileType: 'resume' | 'document') => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/documents/upload?file_type=${fileType}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData,
      });

      if (res.ok) {
        alert(`${file.name} uploaded successfully!`);
        fetchData();
      } else {
        const err = await res.json();
        alert(`Upload failed: ${err.detail || 'Unknown error'}`);
      }
    } catch (e) {
      console.error(e);
      alert('Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteDocument = async (id: number) => {
    if (!confirm('Are you sure you want to delete this document? This will also wipe its vectors from AI memory.')) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/documents/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        fetchData();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteSession = async (id: number) => {
    if (!confirm('Are you sure you want to delete this session?')) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        fetchData();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateSession = async () => {
    if (!sessionCompany.trim()) {
      alert('Please specify a company name.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          company: sessionCompany,
          job_description: sessionJD,
          custom_instructions: customInstructions,
          attached_doc_ids: attachedDocs,
          mode: selectedMode,
          mode_id: selectedMode
        })
      });

      if (res.ok) {
        const newSession = await res.json();
        setIsModalOpen(false);
        // Clear modal state
        setSessionCompany('');
        setSessionJD('');
        setCustomInstructions('');
        setAttachedDocs([]);
        // Route to the Copilot workspace with this session ID
        navigate(`/session/${newSession.id}`);
      } else {
        const err = await res.json();
        alert(`Failed to create session: ${err.detail}`);
      }
    } catch (e) {
      console.error(e);
      alert('Failed to create session.');
    }
  };

  const toggleDocAttachment = (docId: number) => {
    setAttachedDocs(prev => 
      prev.includes(docId) ? prev.filter(id => id !== docId) : [...prev, docId]
    );
  };

  const handleOpenResumeEditor = (doc: any) => {
    setSelectedResume(doc);
    let pd = doc.parsed_data || {};
    if (typeof pd === 'string') {
      try {
        pd = JSON.parse(pd);
      } catch (e) {
        console.error("Failed to parse parsed_data string:", e);
        pd = {};
      }
    }
    if (typeof pd === 'string') {
      try {
        pd = JSON.parse(pd);
      } catch (e) {}
    }
    setEditResumeForm({
      name: pd.name || '',
      email: pd.email || '',
      phone: pd.phone || '',
      skills: pd.skills || '',
      experience: pd.experience || '',
      projects: pd.projects || '',
      education: pd.education || '',
      summary: pd.summary || ''
    });
    setIsResumeModalOpen(true);
  };

  const handleSaveResumeDetails = async () => {
    if (!selectedResume) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/documents/${selectedResume.id}`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ parsed_data: editResumeForm })
      });
      if (res.ok) {
        alert('Resume details updated successfully!');
        setIsResumeModalOpen(false);
        fetchData();
      } else {
        const err = await res.json();
        alert(`Failed to save details: ${err.detail || 'Unknown error'}`);
      }
    } catch (e) {
      console.error(e);
      alert('Error saving details.');
    }
  };

  const handleOpenTranscript = async (session: any) => {
    setSelectedSession(session);
    setIsTranscriptModalOpen(true);
    setSessionTranscript([]);
    setSessionNotes(null);
    setNotesError('');
    setNotepadNote('');
    try {
      setNotepadDraft(localStorage.getItem(`interviewos.notepad.${session.id}`) || '');
    } catch {
      setNotepadDraft('');
    }
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions/${session.id}/transcript`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setSessionTranscript(data);
      }
    } catch (e) {
      console.error(e);
    }
    // Load previously generated notes, if any (404 = none yet, not an error).
    try {
      const notesRes = await fetch(`${API_BASE_URL}/api/v1/sessions/${session.id}/notes`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (notesRes.ok) {
        const notesData = await notesRes.json();
        if (notesData && (notesData.summary || notesData.key_points || notesData.decisions || notesData.action_items)) {
          setSessionNotes(notesData);
        }
      }
    } catch (e) {
      console.error(e);
    }
  };

  const notesToMarkdown = (notes: MeetingNotes, company: string): string => {
    const lines: string[] = [`# Meeting Notes — ${company}`, ''];
    if (notes.summary) lines.push('## Summary', '', notes.summary, '');
    if (notes.key_points?.length) lines.push('## Key Points', '', ...notes.key_points.map(p => `- ${p}`), '');
    if (notes.decisions?.length) lines.push('## Decisions', '', ...notes.decisions.map(d => `- ${d}`), '');
    if (notes.action_items?.length) lines.push('## Action Items', '', ...notes.action_items.map(a => `- [ ] ${a}`), '');
    if (notes.risks?.length) {
      lines.push('## Risks', '', ...notes.risks.map(r => {
        const text = typeof r === 'string' ? r : r.risk;
        const owner = typeof r === 'string' ? undefined : r.owner;
        return `- ${text}${owner ? ` (owner: ${owner})` : ''}`;
      }), '');
    }
    if (notes.owners && Object.keys(notes.owners).length) {
      lines.push('## Owners', '', ...Object.entries(notes.owners).map(([item, owner]) => `- ${item}: ${owner}`), '');
    }
    return lines.join('\n');
  };

  const handleNotepadChange = (value: string) => {
    setNotepadDraft(value);
    if (!selectedSession) return;
    try {
      localStorage.setItem(`interviewos.notepad.${selectedSession.id}`, value);
    } catch { /* ignore */ }
    setNotepadNote('Draft saved on this device.');
  };

  const handleSaveNotepadToSession = async () => {
    if (!selectedSession) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions/${selectedSession.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes_draft: notepadDraft }),
      });
      setNotepadNote(
        res.ok
          ? 'Notepad saved to the session.'
          : 'Saved on this device only — the server does not store notepad drafts yet.',
      );
    } catch {
      setNotepadNote('Saved on this device only — could not reach the server.');
    }
  };

  const handleGenerateNotes = async () => {
    if (!selectedSession) return;
    setIsGeneratingNotes(true);
    setNotesError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions/${selectedSession.id}/notes?template=${encodeURIComponent(notesTemplate)}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSessionNotes(data);
      } else {
        setNotesError(data.detail || 'Failed to generate notes. The notes endpoint may not be available yet.');
      }
    } catch (e) {
      console.error(e);
      setNotesError('Could not reach the server to generate notes.');
    } finally {
      setIsGeneratingNotes(false);
    }
  };

  const handleCopyNotes = async () => {
    if (!sessionNotes || !selectedSession) return;
    try {
      await navigator.clipboard.writeText(notesToMarkdown(sessionNotes, selectedSession.company));
    } catch (e) {
      console.error(e);
      setNotesError('Could not copy notes to the clipboard.');
    }
  };

  const handleDownloadNotes = () => {
    if (!sessionNotes || !selectedSession) return;
    const blob = new Blob([notesToMarkdown(sessionNotes, selectedSession.company)], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meeting-notes-${selectedSession.company.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${selectedSession.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleResearchCompany = async () => {
    const company = researchCompany.trim();
    if (!company) {
      setResearchError('Enter a company name first.');
      return;
    }
    setIsResearching(true);
    setResearchError('');
    setResearchResult(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/stream/company-research`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_name: company, ...(summaryModel ? { model_id: summaryModel } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
      // The backend returns dossier fields at the top level; older shapes
      // nest them under `dossier`. Accept both.
      const dossier = data.dossier ?? (
        (data.overview || data.products || data.tech_stack || data.interview_focus || data.jd_coverage || data.salary_notes)
          ? {
              overview: data.overview ?? '',
              products: data.products ?? '',
              tech_stack: data.tech_stack ?? '',
              interview_focus: data.interview_focus ?? '',
              jd_coverage: data.jd_coverage ?? [],
              salary_notes: data.salary_notes ?? '',
            }
          : undefined
      );
      setResearchResult({
        company: data.company || company,
        brief: data.brief || '',
        sources_label: data.sources_label || '',
        dossier,
        sources: Array.isArray(data.sources)
          ? data.sources.map((s: { title?: string; url: string }) => ({ title: s.title, url: s.url }))
          : undefined,
      });
    } catch (e) {
      console.error(e);
      setResearchError(e instanceof Error ? e.message : 'Company research failed.');
    } finally {
      setIsResearching(false);
    }
  };

  const handleGenerateSummary = async () => {
    if (!selectedSession) return;
    setIsGeneratingSummary(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/sessions/${selectedSession.id}/summary?model_id=${summaryModel}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        const updatedSummary = data.summary;
        setSelectedSession((prev: any) => prev ? { ...prev, summary: updatedSummary } : null);
        setSessions((prev: SessionConfig[]) => prev.map(s => s.id === selectedSession.id ? { ...s, summary: updatedSummary } : s));
      } else {
        alert(data.detail || 'Failed to generate summary.');
      }
    } catch (e) {
      console.error(e);
      alert('Error generating summary.');
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  const filteredSessions = (() => {
    if (serverSearchResults) return serverSearchResults;
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.company.toLowerCase().includes(q) ||
        s.job_description?.toLowerCase().includes(q) ||
        s.summary?.toLowerCase().includes(q),
    );
  })();

  const resumes = documents.filter(d => d.file_type === 'resume');
  const regularDocs = documents.filter(d => d.file_type === 'document');

  return (
    <div className={`${theme} flex h-screen overflow-hidden relative`}>
      {/* Background Noise and Ambience */}
      <div className="noise-overlay" />
      {/* Brand Watermark */}
      <BrandWatermark />
      <div className="absolute top-[-20%] right-[-10%] w-[600px] h-[600px] rounded-full bg-gradient-to-br from-indigo-500/5 to-purple-500/0 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-10%] left-[-10%] w-[500px] h-[500px] rounded-full bg-gradient-to-tr from-emerald-500/5 to-indigo-500/0 blur-[100px] pointer-events-none" />

      <div className="flex-1 flex bg-[#FCFAF6] dark:bg-[#060814] text-slate-800 dark:text-slate-100 font-sans transition-colors duration-300">
        
        {/* Sidebar */}
        <aside className="w-66 bg-white/60 dark:bg-[#0A0E1A]/40 backdrop-blur-md border-r border-slate-200/60 dark:border-white/5 flex flex-col justify-between transition-colors duration-300 z-10">
          <div className="p-6">
            {/* Logo */}
            <Logo theme={theme} className="mb-10 mt-2" />

            {/* Nav List */}
            <nav className="space-y-1.5">
              <button 
                onClick={() => setActiveTab('home')}
                className={`w-full flex items-center space-x-3.5 px-4.5 py-3 rounded-xl text-sm font-medium transition-all ${
                  activeTab === 'home' 
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm' 
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
                <span>Dashboard</span>
              </button>
              
              <button 
                onClick={() => setActiveTab('sessions')}
                className={`w-full flex items-center space-x-3.5 px-4.5 py-3 rounded-xl text-sm font-medium transition-all ${
                  activeTab === 'sessions' 
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm' 
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                <span>Call Sessions</span>
              </button>

              <button 
                onClick={() => setActiveTab('resumes')}
                className={`w-full flex items-center space-x-3.5 px-4.5 py-3 rounded-xl text-sm font-medium transition-all ${
                  activeTab === 'resumes' 
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm' 
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                <span>CVs & Resumes</span>
              </button>

              <button 
                onClick={() => setActiveTab('documents')}
                className={`w-full flex items-center space-x-3.5 px-4.5 py-3 rounded-xl text-sm font-medium transition-all ${
                  activeTab === 'documents' 
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm' 
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                <span>Documents</span>
              </button>
            </nav>
          </div>

          {/* User profile & controls */}
          <div className="p-6 border-t border-slate-200/60 dark:border-white/5 bg-slate-50/50 dark:bg-black/10 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-sm font-semibold text-slate-800 dark:text-white truncate max-w-[120px]">{user?.email}</div>
                <div className="text-[9px] font-mono text-indigo-600 dark:text-indigo-400 uppercase tracking-widest font-semibold mt-0.5">{user?.role}</div>
              </div>
              <button 
                onClick={handleThemeToggle}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
                title="Toggle Theme"
              >
                {theme === 'dark' ? (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
                )}
              </button>
            </div>
            {user?.role === 'admin' && (
              <a href="/admin" className="block text-xs font-semibold text-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 mb-2 transition-colors">Admin Panel</a>
            )}
            <a href="/settings" className="block text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white mb-2 transition-colors">{t('nav.settings')}</a>
            <button onClick={logout} className="w-full text-left text-xs font-semibold text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors">Logout</button>
          </div>
        </aside>

        {/* Content Panel */}
        <main className="flex-1 flex flex-col min-h-0 overflow-y-auto p-8 lg:p-12 z-10 relative">
          
          {/* TAB: Home / Overview */}
          {activeTab === 'home' && (
            <div className="space-y-10 max-w-5xl">
              <div>
                <h2 className="text-5xl font-serif text-slate-900 dark:text-white tracking-tight">Welcome back</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 font-medium">Get ready for your next interview with InterviewOS.</p>
              </div>

              {/* Start Session Quick Card */}
              <div className="p-8 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] flex flex-col md:flex-row md:items-center md:justify-between gap-8 transition-all hover:border-indigo-500/20">
                <div className="space-y-2.5">
                  <h3 className="text-2xl font-serif text-slate-900 dark:text-white">Start a new call session</h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl leading-relaxed">Initialize your AI Copilot. The AI will listen, analyze real-time audio, and output optimal candidate-customized answers formatted for instant reading.</p>
                </div>
                <button 
                  onClick={() => setIsModalOpen(true)}
                  className="px-6 py-3.5 rounded-xl text-sm font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-all shadow-md shadow-indigo-500/5 self-start md:self-auto shrink-0 hover:scale-[1.02]"
                >
                  Start Session
                </button>
              </div>

              {/* Quick Actions Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                
                {/* CV Box */}
                <div className="p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] space-y-5 hover:border-indigo-500/20 hover:translate-y-[-2px] transition-all duration-300">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest font-mono">CVs & Resumes</h4>
                    <span className="text-[10px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md font-semibold border border-indigo-500/10">{resumes.length} Uploaded</span>
                  </div>
                  <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">Upload your resume. The AI Copilot uses this to customize replies specifically to your background and career history.</p>
                  
                  <div className="flex items-center justify-between pt-2">
                    <label className={`px-4.5 py-2.5 bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 rounded-xl text-xs font-semibold cursor-pointer transition-all hover:scale-[1.02] ${
                      isUploading ? 'pointer-events-none opacity-50' : ''
                    }`}>
                      {isUploading ? 'Uploading...' : 'Upload Resume'}
                      <input type="file" onChange={(e) => handleFileUpload(e, 'resume')} className="hidden" accept=".pdf,.doc,.docx,.txt" disabled={isUploading} />
                    </label>
                    <button onClick={() => setActiveTab('resumes')} className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline">View All &rarr;</button>
                  </div>
                </div>

                {/* Docs Box */}
                <div className="p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] space-y-5 hover:border-indigo-500/20 hover:translate-y-[-2px] transition-all duration-300">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest font-mono">Reference Documents</h4>
                    <span className="text-[10px] font-mono bg-emerald-500/5 text-emerald-600 dark:text-emerald-400 px-2.5 py-1 rounded-md font-semibold border border-emerald-500/10">{regularDocs.length} Uploaded</span>
                  </div>
                  <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">Add other reference materials such as company cheatsheets, system designs, or projects to inform the AI.</p>
                  
                  <div className="flex items-center justify-between pt-2">
                    <label className={`px-4.5 py-2.5 bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 rounded-xl text-xs font-semibold cursor-pointer transition-all hover:scale-[1.02] ${
                      isUploading ? 'pointer-events-none opacity-50' : ''
                    }`}>
                      {isUploading ? 'Uploading...' : 'Upload Document'}
                      <input type="file" onChange={(e) => handleFileUpload(e, 'document')} className="hidden" accept=".pdf,.doc,.docx,.txt" disabled={isUploading} />
                    </label>
                    <button onClick={() => setActiveTab('documents')} className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline">View All &rarr;</button>
                  </div>
                </div>

              </div>

              {/* Daily brief (F30) */}
              <DailyBriefCard token={token} sessions={sessions} />

              {/* Profile panel (F11) */}
              <ProfilePanel token={token} />

              {/* Company Research Card */}
              <div className="p-7 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 shadow-[0_8px_30px_rgb(0,0,0,0.02)] space-y-5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest font-mono">Company Research</h4>
                  <span className="text-[10px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md font-semibold border border-indigo-500/10">Model knowledge</span>
                </div>
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">Research a company before your interview — background, what they do, and likely interview focus.</p>
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    value={researchCompany}
                    onChange={e => setResearchCompany(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleResearchCompany()}
                    placeholder="e.g. Google, Stripe..."
                    className="flex-1 min-w-0 px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
                  />
                  <button
                    onClick={handleResearchCompany}
                    disabled={isResearching}
                    className="px-5 py-3 rounded-xl text-xs font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all shrink-0"
                  >
                    {isResearching ? 'Researching…' : 'Research'}
                  </button>
                </div>
                {researchError && (
                  <p className="text-xs text-red-500 dark:text-red-400">{researchError}</p>
                )}
                {researchResult && (
                  <div className="space-y-4 pt-2 border-t border-slate-200/60 dark:border-white/5">
                    <h5 className="text-base font-semibold text-slate-900 dark:text-white pt-2">{researchResult.company}</h5>
                    {researchResult.dossier ? (
                      <div className="space-y-4 text-sm">
                        {researchResult.dossier.overview && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Overview</h6>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{researchResult.dossier.overview}</p>
                          </div>
                        )}
                        {researchResult.dossier.products && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Products</h6>
                            {Array.isArray(researchResult.dossier.products) ? (
                              <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">{researchResult.dossier.products.map((p, i) => <li key={i}>{p}</li>)}</ul>
                            ) : (
                              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{researchResult.dossier.products}</p>
                            )}
                          </div>
                        )}
                        {researchResult.dossier.tech_stack && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Tech stack</h6>
                            <div className="flex flex-wrap gap-1.5">
                              {(Array.isArray(researchResult.dossier.tech_stack) ? researchResult.dossier.tech_stack : [researchResult.dossier.tech_stack]).map((tech, i) => (
                                <span key={i} className="text-[11px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-md border border-indigo-500/10">{tech}</span>
                              ))}
                            </div>
                          </div>
                        )}
                        {researchResult.dossier.interview_focus && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Interview focus</h6>
                            {Array.isArray(researchResult.dossier.interview_focus) ? (
                              <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">{researchResult.dossier.interview_focus.map((f, i) => <li key={i}>{f}</li>)}</ul>
                            ) : (
                              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{researchResult.dossier.interview_focus}</p>
                            )}
                          </div>
                        )}
                        {researchResult.dossier.jd_coverage && researchResult.dossier.jd_coverage.length > 0 && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">JD coverage</h6>
                            <table className="w-full text-left text-xs border-collapse">
                              <thead>
                                <tr className="text-[9px] font-mono font-bold text-slate-400 uppercase tracking-widest border-b border-slate-200 dark:border-white/10">
                                  <th className="py-2 pr-3">Requirement</th>
                                  <th className="py-2 pr-3">Covered</th>
                                  <th className="py-2">Evidence</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                {researchResult.dossier.jd_coverage.map((row, i) => (
                                  <tr key={i} className="text-slate-700 dark:text-slate-300">
                                    <td className="py-2 pr-3 font-medium">{row.requirement}</td>
                                    <td className="py-2 pr-3">{typeof row.covered === 'boolean' ? (row.covered ? 'Yes' : 'No') : (row.covered ?? '—')}</td>
                                    <td className="py-2">{row.evidence ?? '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {researchResult.dossier.salary_notes && (
                          <div>
                            <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Salary notes</h6>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{researchResult.dossier.salary_notes}</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="prose prose-slate dark:prose-invert prose-sm max-w-none text-slate-700 dark:text-slate-300">
                        <ReactMarkdown>{researchResult.brief}</ReactMarkdown>
                      </div>
                    )}
                    {researchResult.sources && researchResult.sources.length > 0 && (
                      <div>
                        <h6 className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Sources</h6>
                        <ul className="space-y-1">
                          {researchResult.sources.map((s, i) => (
                            <li key={i}>
                              <a href={s.url} target="_blank" rel="noreferrer" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline break-all">
                                {s.title || s.url}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {researchResult.sources_label && (
                      <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500">{researchResult.sources_label}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: Call Sessions */}
          {activeTab === 'sessions' && (
            <div className="space-y-6 max-w-5xl">
              <div className="flex justify-between items-end">
                <div>
                  <h2 className="text-4xl font-serif text-slate-900 dark:text-white tracking-tight">Call Sessions</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Review your past sessions or start a new call.</p>
                </div>
                <button 
                  onClick={() => setIsModalOpen(true)}
                  className="px-4.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-all hover:scale-[1.02]"
                >
                  Start New Session
                </button>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="search"
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                  placeholder="Search sessions by company or text…"
                  aria-label="Search sessions"
                  className="flex-1 min-w-0 px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-[#0B0F19]/50 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
                />
                {sessionSearch && (
                  <span className="text-xs font-mono text-slate-400 shrink-0">{filteredSessions.length} match{filteredSessions.length === 1 ? '' : 'es'}</span>
                )}
              </div>

              {filteredSessions.length === 0 ? (
                <div className="p-16 text-center border border-dashed border-slate-200 dark:border-white/10 rounded-3xl bg-white/50 dark:bg-[#0B0F19]/50 backdrop-blur-md text-slate-400 dark:text-slate-500">
                  <svg className="w-12 h-12 mx-auto mb-4 opacity-50 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                  <p className="font-semibold text-sm">{sessionSearch ? 'No sessions match your search.' : 'No call sessions yet.'}</p>
                </div>
              ) : (
                <div className="bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md rounded-3xl border border-slate-200/60 dark:border-white/5 overflow-hidden shadow-[0_8px_30px_rgb(0,0,0,0.01)] transition-all">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="bg-slate-50 dark:bg-black/20 border-b border-slate-100 dark:border-white/5">
                      <tr className="text-[10px] font-mono font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                        <th className="px-6 py-4.5">Company</th>
                        <th className="px-6 py-4.5">Date</th>
                        <th className="px-6 py-4.5">Attached Context</th>
                        <th className="px-6 py-4.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {filteredSessions.map(s => (
                        <tr key={s.id} className="hover:bg-slate-100/30 dark:hover:bg-white/5 transition-colors">
                          <td className="px-6 py-4 font-semibold text-slate-900 dark:text-white">{s.company}</td>
                          <td className="px-6 py-4 text-xs font-mono text-slate-400 dark:text-slate-500">{new Date(s.created_at).toLocaleDateString()}</td>
                          <td className="px-6 py-4">
                            <div className="flex flex-wrap gap-1.5">
                              {s.attached_documents.map(d => (
                                <span key={d.id} className="text-[9px] font-mono bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 px-2.5 py-0.5 rounded font-medium border border-indigo-500/10 truncate max-w-[140px]">
                                  {d.filename}
                                </span>
                              ))}
                              {s.attached_documents.length === 0 && <span className="text-xs text-slate-400">None</span>}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right space-x-3.5">
                            <button 
                              onClick={() => handleOpenTranscript(s)}
                              className="text-xs font-bold text-slate-600 dark:text-slate-300 hover:opacity-85"
                            >
                              View Transcript
                            </button>
                            <button 
                              onClick={() => navigate(`/session/${s.id}`)}
                              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:opacity-85"
                            >
                              Join Call
                            </button>
                            <button 
                              onClick={() => handleDeleteSession(s.id)}
                              className="text-xs font-bold text-red-500 hover:opacity-85"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB: CVs & Resumes */}
          {activeTab === 'resumes' && (
            <div className="space-y-6 max-w-5xl">
              <div className="flex justify-between items-end">
                <div>
                  <h2 className="text-4xl font-serif text-slate-900 dark:text-white tracking-tight">CVs & Resumes</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Upload resumes. The AI uses this context to remember who is giving the interview.</p>
                </div>
                <label className={`px-4.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 cursor-pointer transition-all hover:scale-[1.02] ${
                  isUploading ? 'pointer-events-none opacity-50' : ''
                }`}>
                  {isUploading ? 'Uploading...' : 'Upload Resume'}
                  <input type="file" onChange={(e) => handleFileUpload(e, 'resume')} className="hidden" accept=".pdf,.doc,.docx,.txt" disabled={isUploading} />
                </label>
              </div>

              {resumes.length === 0 ? (
                <div className="p-16 text-center border border-dashed border-slate-200 dark:border-white/10 rounded-3xl bg-white/50 dark:bg-[#0B0F19]/50 backdrop-blur-md text-slate-400 dark:text-slate-500">
                  <svg className="w-12 h-12 mx-auto mb-4 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  <p className="font-semibold text-sm">No resumes uploaded yet.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {resumes.map(r => (
                    <div key={r.id} className="p-6 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 flex flex-col justify-between space-y-5 shadow-sm hover:border-indigo-500/20 transition-all duration-300">
                      <div className="flex items-start space-x-3.5">
                        <div className="p-3 bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 rounded-2xl border border-indigo-500/10">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-semibold text-sm truncate text-slate-800 dark:text-white" title={r.filename}>{r.filename}</h4>
                          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1 block">{new Date(r.created_at).toLocaleDateString()}</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-100 dark:border-white/5 pt-4">
                        <button onClick={() => handleOpenResumeEditor(r)} className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:opacity-85">Edit Details</button>
                        <button onClick={() => handleDeleteDocument(r.id)} className="text-xs font-bold text-red-500 hover:opacity-85">Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: Documents */}
          {activeTab === 'documents' && (
            <div className="space-y-6 max-w-5xl">
              <div className="flex justify-between items-end">
                <div>
                  <h2 className="text-4xl font-serif text-slate-900 dark:text-white tracking-tight">Documents</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Upload reference sheets, guides, or cheat sheets for the AI model.</p>
                </div>
                <label className={`px-4.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 cursor-pointer transition-all hover:scale-[1.02] ${
                  isUploading ? 'pointer-events-none opacity-50' : ''
                }`}>
                  {isUploading ? 'Uploading...' : 'Upload Document'}
                  <input type="file" onChange={(e) => handleFileUpload(e, 'document')} className="hidden" accept=".pdf,.doc,.docx,.txt" disabled={isUploading} />
                </label>
              </div>

              {regularDocs.length === 0 ? (
                <div className="p-16 text-center border border-dashed border-slate-200 dark:border-white/10 rounded-3xl bg-white/50 dark:bg-[#0B0F19]/50 backdrop-blur-md text-slate-400 dark:text-slate-500">
                  <svg className="w-12 h-12 mx-auto mb-4 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                  <p className="font-semibold text-sm">No documents uploaded yet.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {regularDocs.map(d => (
                    <div key={d.id} className="p-6 rounded-3xl bg-white/70 dark:bg-[#0B0F19]/50 backdrop-blur-md border border-slate-200/60 dark:border-white/5 flex flex-col justify-between space-y-5 shadow-sm hover:border-emerald-500/20 transition-all duration-300">
                      <div className="flex items-start space-x-3.5">
                        <div className="p-3 bg-emerald-500/5 text-emerald-600 dark:text-emerald-400 rounded-2xl border border-emerald-500/10">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" /></svg>
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-semibold text-sm truncate text-slate-800 dark:text-white" title={d.filename}>{d.filename}</h4>
                          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1 block">{new Date(d.created_at).toLocaleDateString()}</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-100 dark:border-white/5 pt-4">
                        <span className="text-[9px] font-mono font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10 uppercase">Reference</span>
                        <button onClick={() => handleDeleteDocument(d.id)} className="text-xs font-bold text-red-500 hover:opacity-85">Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </main>
      </div>

      {/* START SESSION MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-lg bg-white dark:bg-[#0A0D1A] border border-slate-200 dark:border-white/10 rounded-3xl overflow-hidden shadow-2xl p-6.5 space-y-6 transition-all duration-300">
            
            {/* Modal Title */}
            <div className="flex items-center justify-between">
              <h3 className="text-2xl font-serif text-slate-900 dark:text-white">Start Interview Session</h3>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Inputs */}
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest">Company</label>
                <input 
                  type="text" 
                  value={sessionCompany}
                  onChange={e => setSessionCompany(e.target.value)}
                  placeholder="e.g. Google, Microsoft..."
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all placeholder-slate-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest">Job Description</label>
                <textarea 
                  value={sessionJD}
                  onChange={e => setSessionJD(e.target.value)}
                  placeholder="Paste the job description or requirements here..."
                  rows={3}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all placeholder-slate-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest">Custom Instructions</label>
                <textarea 
                  value={customInstructions}
                  onChange={e => setCustomInstructions(e.target.value)}
                  placeholder="e.g. 'Answer concisely, act as a senior developer, focus on cloud security...'"
                  rows={2}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all placeholder-slate-400"
                />
              </div>

              {/* Mode picker (F15) */}
              <ModePicker
                modes={modes}
                value={selectedMode}
                onChange={setSelectedMode}
                token={token}
                onModesChange={setModes}
              />

              {/* Attach CVs & Docs Multi-select */}
              <div className="space-y-2">
                <label className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest block">Attach Context Documents</label>
                {documents.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No documents available to attach. Upload resumes/documents first.</p>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1.5 p-2 rounded-xl bg-slate-50/50 dark:bg-[#0B0F19]/20 border border-slate-200 dark:border-white/5">
                    {documents.map(d => (
                      <label key={d.id} className="flex items-center space-x-3 text-xs p-2 rounded-lg hover:bg-slate-100/50 dark:hover:bg-white/5 cursor-pointer transition-colors">
                        <input 
                          type="checkbox" 
                          checked={attachedDocs.includes(d.id)}
                          onChange={() => toggleDocAttachment(d.id)}
                          className="rounded text-indigo-500 focus:ring-indigo-500"
                        />
                        <span className="truncate text-slate-800 dark:text-slate-300 font-semibold">{d.filename}</span>
                        <span className={`text-[8px] font-mono uppercase font-bold ml-auto px-1.5 py-0.5 rounded border ${
                          d.file_type === 'resume' 
                            ? 'bg-indigo-500/5 text-indigo-600 dark:text-indigo-400 border-indigo-500/10' 
                            : 'bg-emerald-500/5 text-emerald-600 dark:text-emerald-400 border-emerald-500/10'
                        }`}>
                          {d.file_type}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Buttons */}
            <div className="flex items-center justify-end space-x-3.5 pt-2">
              <button 
                onClick={() => setIsModalOpen(false)}
                className="px-5 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                Close
              </button>
              <button 
                onClick={handleCreateSession}
                className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-all hover:scale-[1.02]"
              >
                Create
              </button>
            </div>

          </div>
        </div>
      )}

      {/* RESUME DETAILS EDITOR MODAL */}
      {isResumeModalOpen && selectedResume && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-white dark:bg-[#0A0D1A] border border-slate-200 dark:border-white/10 rounded-3xl overflow-hidden shadow-2xl p-6.5 space-y-6 transition-all duration-300">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-2xl font-serif text-slate-900 dark:text-white">Edit Candidate CV Details</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono">CV: {selectedResume.filename}</p>
              </div>
              <button 
                onClick={() => setIsResumeModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 max-h-[400px] overflow-y-auto pr-1">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Full Name</label>
                <input 
                  type="text" 
                  value={editResumeForm.name} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Email</label>
                <input 
                  type="email" 
                  value={editResumeForm.email} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, email: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Phone</label>
                <input 
                  type="text" 
                  value={editResumeForm.phone} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, phone: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Skills (Comma-separated)</label>
                <input 
                  type="text" 
                  value={editResumeForm.skills} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, skills: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Professional Summary</label>
                <textarea 
                  value={editResumeForm.summary} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, summary: e.target.value }))}
                  rows={2}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Work Experience</label>
                <textarea 
                  value={editResumeForm.experience} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, experience: e.target.value }))}
                  rows={3}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Key Projects</label>
                <textarea 
                  value={editResumeForm.projects} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, projects: e.target.value }))}
                  rows={3}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <label className="text-[10px] font-bold font-mono text-slate-400 uppercase tracking-widest block">Education Details</label>
                <textarea 
                  value={editResumeForm.education} 
                  onChange={e => setEditResumeForm(prev => ({ ...prev, education: e.target.value }))}
                  rows={2}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                />
              </div>
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2">
              <button 
                onClick={() => setIsResumeModalOpen(false)}
                className="px-5 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={handleSaveResumeDetails}
                className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition-all hover:scale-[1.02]"
              >
                Save Extracted Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SESSION TRANSCRIPT & SUMMARY MODAL */}
      {isTranscriptModalOpen && selectedSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-3xl bg-white dark:bg-[#0A0D1A] border border-slate-200 dark:border-white/10 rounded-3xl overflow-hidden shadow-2xl p-6.5 space-y-6 transition-all duration-300">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-2xl font-serif text-slate-900 dark:text-white">Session logs: {selectedSession.company}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono">{new Date(selectedSession.created_at).toLocaleString()}</p>
              </div>
              <button 
                onClick={() => setIsTranscriptModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-6 max-h-[420px] overflow-y-auto pr-1">
              
              {/* Left Column: Transcript Logs */}
              <div className="md:col-span-3 space-y-4 border-r border-slate-200/60 dark:border-white/5 pr-4 max-h-[400px] overflow-y-auto">
                <h4 className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest font-semibold">Question & Copilot Answer logs</h4>
                
                {sessionTranscript.length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500 italic py-8 text-center">No messages recorded in this session yet.</p>
                ) : (
                  <div className="space-y-4">
                    {sessionTranscript.map((msg, idx) => (
                      <div key={idx} className={`p-3 rounded-2xl text-xs space-y-1 border ${
                        msg.role === 'interviewer'
                          ? 'bg-slate-100/50 dark:bg-white/5 border-slate-200/50 dark:border-white/5 text-slate-800 dark:text-slate-200'
                          : 'bg-indigo-500/5 border-indigo-500/10 text-slate-800 dark:text-indigo-200'
                      }`}>
                        <span className="text-[9px] font-mono font-bold uppercase tracking-wider block opacity-70">
                          {msg.role === 'interviewer' ? 'Interviewer Query' : 'Copilot Suggestion'}
                        </span>
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Right Column: Performance Summary */}
              <div className="md:col-span-2 space-y-4 max-h-[400px] overflow-y-auto flex flex-col justify-between">
                <div className="space-y-3 flex-1">
                  <h4 className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest font-semibold">Session Summary</h4>
                  {selectedSession.summary ? (
                    <div className="p-3.5 rounded-2xl bg-indigo-500/5 border border-indigo-500/10 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap max-h-[220px] overflow-y-auto">
                      {selectedSession.summary}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500 italic">No summary generated yet. Select a model below to compile a summary.</p>
                  )}
                </div>

                <div className="space-y-2.5 pt-3 border-t border-slate-200/60 dark:border-white/5">
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider block">Summary Engine</label>
                    <select
                      value={summaryModel}
                      onChange={e => setSummaryModel(e.target.value)}
                      className="w-full text-xs bg-slate-50 dark:bg-[#0B0F19]/40 border border-slate-200 dark:border-white/10 rounded-xl p-2 text-slate-900 dark:text-indigo-300 font-semibold focus:outline-none"
                    >
                      {availableModels.map(m => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                  
                  <button
                    onClick={handleGenerateSummary}
                    disabled={isGeneratingSummary || sessionTranscript.length === 0}
                    className="w-full px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-950 dark:bg-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center space-x-2"
                  >
                    {isGeneratingSummary ? (
                      <>
                        <svg className="animate-spin h-3 w-3 text-current" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                        <span>Summarizing...</span>
                      </>
                    ) : (
                      <span>Compile Session Summary</span>
                    )}
                  </button>
                </div>
              </div>

            </div>

            {/* Notes */}
            <div className="space-y-4 pt-4 border-t border-slate-200/60 dark:border-white/5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <h4 className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest font-semibold">Notes</h4>
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="flex items-center gap-2 text-[10px] font-bold font-mono text-slate-400 uppercase tracking-wider">
                    Template
                    <select
                      value={notesTemplate}
                      onChange={(e) => setNotesTemplate(e.target.value)}
                      aria-label="Notes template"
                      className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-xs normal-case tracking-normal font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                    >
                      <option value="interview">Interview</option>
                      <option value="meeting">Meeting</option>
                      <option value="lecture">Lecture</option>
                    </select>
                  </label>
                  {sessionNotes && (
                    <ExportMenu
                      notes={sessionNotes}
                      markdown={notesToMarkdown(sessionNotes, selectedSession.company)}
                      company={selectedSession.company}
                      webhookUrl={webhookUrl}
                      onCopy={handleCopyNotes}
                      onDownload={handleDownloadNotes}
                    />
                  )}
                  <button
                    onClick={handleGenerateNotes}
                    disabled={isGeneratingNotes || sessionTranscript.length === 0}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    {isGeneratingNotes ? 'Generating…' : sessionNotes ? 'Regenerate notes' : 'Generate notes'}
                  </button>
                </div>
              </div>
              {notesError && (
                <p className="text-xs text-red-500 dark:text-red-400">{notesError}</p>
              )}
              {sessionNotes ? (
                <div className="space-y-4 text-xs leading-relaxed">
                  {sessionNotes.summary && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Summary</h5>
                      <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{sessionNotes.summary}</p>
                    </div>
                  )}
                  {sessionNotes.key_points && sessionNotes.key_points.length > 0 && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Key Points</h5>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                        {sessionNotes.key_points.map((p, i) => <li key={i}>{p}</li>)}
                      </ul>
                    </div>
                  )}
                  {sessionNotes.decisions && sessionNotes.decisions.length > 0 && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Decisions</h5>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                        {sessionNotes.decisions.map((d, i) => <li key={i}>{d}</li>)}
                      </ul>
                    </div>
                  )}
                  {sessionNotes.action_items && sessionNotes.action_items.length > 0 && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Action Items</h5>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                        {sessionNotes.action_items.map((a, i) => <li key={i}>{a}</li>)}
                      </ul>
                    </div>
                  )}
                  {sessionNotes.risks && sessionNotes.risks.length > 0 && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Risks</h5>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                        {sessionNotes.risks.map((r, i) => (
                          <li key={i}>
                            {typeof r === 'string' ? r : r.risk}
                            {typeof r !== 'string' && r.owner && (
                              <span className="text-slate-400 dark:text-slate-500"> — owner: {r.owner}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {sessionNotes.owners && Object.keys(sessionNotes.owners).length > 0 && (
                    <div>
                      <h5 className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider mb-1">Owners</h5>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                        {Object.entries(sessionNotes.owners).map(([item, owner]) => (
                          <li key={item}>{item}: <span className="font-semibold">{owner}</span></li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-400 dark:text-slate-500 italic">No notes yet. Generate structured notes from this session&apos;s transcript.</p>
              )}
            </div>

            {/* Per-session notepad (F33): draft lives in localStorage per session id */}
            <div className="space-y-3 pt-4 border-t border-slate-200/60 dark:border-white/5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <h4 className="text-[10px] font-bold font-mono text-slate-400 dark:text-slate-500 uppercase tracking-widest font-semibold">Notepad</h4>
                <button
                  onClick={() => void handleSaveNotepadToSession()}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
                >
                  Save to session
                </button>
              </div>
              <textarea
                value={notepadDraft}
                onChange={(e) => handleNotepadChange(e.target.value)}
                placeholder="Jot down thoughts during or after the call…"
                rows={4}
                aria-label="Session notepad"
                className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#0B0F19]/40 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 placeholder-slate-400"
              />
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {notepadNote || 'Drafts are saved on this device automatically, per session.'}
              </p>
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2 border-t border-slate-200/60 dark:border-white/5">
              <button 
                onClick={() => setIsTranscriptModalOpen(false)}
                className="px-5 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showOnboarding && <Onboarding onDone={() => setShowOnboarding(false)} />}
    </div>
  );
}
