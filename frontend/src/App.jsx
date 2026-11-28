import { useState } from "react";

const initialCourses = [
  { code: "CSE 4104", title: "Software Engineering", teacher: "Course Instructor", progress: 72 },
  { code: "CSE 3202", title: "Database Management", teacher: "Course Instructor", progress: 48 },
  { code: "CSE 3301", title: "Computer Networks", teacher: "Course Instructor", progress: 86 }
];

function Header({ page, setPage }) {
  return (
    <header className="topbar">
      <button className="brand" onClick={() => setPage("Home")} aria-label="Go to home">
        <span className="brand-mark">C</span>
        <span>Campus<span className="brand-accent">Connect</span></span>
      </button>
      <nav>
        {["Home", "Dashboard", "Resources", "AI Assistant"].map(item => (
          <button key={item} className={page === item ? "nav-link active" : "nav-link"} onClick={() => setPage(item)}>
            {item}
          </button>
        ))}
      </nav>
      <button className="profile-chip" onClick={() => setPage("Profile")}>AZ <span>Profile</span></button>
    </header>
  );
}

function Home({ setPage }) {
  return (
    <main>
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">YOUR UNIVERSITY, CONNECTED</span>
          <h1>Learn, share and<br /><span>grow together.</span></h1>
          <p>A single place for university resources, collaboration and AI-powered study support.</p>
          <div className="hero-actions">
            <button className="primary-btn" onClick={() => setPage("Register")}>Get started</button>
            <button className="secondary-btn" onClick={() => setPage("Dashboard")}>Explore dashboard</button>
          </div>
          <div className="hero-note"><span className="dot" /> Designed for students and teachers</div>
        </div>
        <div className="hero-card">
          <div className="mini-window">
            <div className="window-head"><span /><span /><span /><b>My learning space</b></div>
            <div className="mini-welcome">Good morning, Arnob 👋</div>
            <div className="mini-sub">Here is your learning overview.</div>
            <div className="mini-stats">
              <div><strong>08</strong><small>Courses</small></div>
              <div><strong>12</strong><small>Resources</small></div>
              <div><strong>04</strong><small>Notices</small></div>
            </div>
            <div className="mini-course"><span className="course-icon">📘</span><div><b>Software Engineering</b><small>Continue learning</small></div><span className="arrow">↗</span></div>
            <div className="mini-course"><span className="course-icon purple">✦</span><div><b>AI Study Assistant</b><small>Ask an academic question</small></div><span className="arrow">↗</span></div>
          </div>
          <div className="floating-tag">✦ AI-powered learning</div>
        </div>
      </section>
      <section className="feature-section">
        <div className="section-heading"><span className="eyebrow">ONE PLATFORM, MANY POSSIBILITIES</span><h2>Everything you need to learn better</h2></div>
        <div className="feature-grid">
          <Feature icon="📚" title="Resource Management" text="Organize and access course notes, PDFs and learning materials." />
          <Feature icon="✦" title="AI Study Assistant" text="Get help understanding academic topics and concepts." />
          <Feature icon="🤝" title="Collaboration" text="Stay connected with classmates and teachers." />
        </div>
      </section>
    </main>
  );
}

function Feature({ icon, title, text }) {
  return <article className="feature-card"><span className="feature-icon">{icon}</span><h3>{title}</h3><p>{text}</p></article>;
}

function Dashboard() {
  return (
    <main className="page-wrap">
      <div className="page-title-row"><div><span className="eyebrow">STUDENT WORKSPACE</span><h1>Dashboard</h1><p className="muted">Welcome back! Here is your academic overview.</p></div><button className="primary-btn">＋ Add resource</button></div>
      <div className="stat-grid">
        <Stat label="Enrolled courses" value="08" icon="📘" />
        <Stat label="Saved resources" value="24" icon="📁" />
        <Stat label="Upcoming meetings" value="02" icon="📅" />
        <Stat label="New notices" value="04" icon="🔔" />
      </div>
      <div className="content-grid">
        <section className="panel"><div className="panel-heading"><h2>My courses</h2><button className="text-btn">View all</button></div>
          {initialCourses.map(course => <div className="course-row" key={course.code}><div className="course-badge">📖</div><div className="course-info"><b>{course.title}</b><small>{course.code} · {course.teacher}</small><div className="progress"><span style={{ width: `${course.progress}%` }} /></div></div><strong className="progress-label">{course.progress}%</strong></div>)}
        </section>
        <section className="panel"><div className="panel-heading"><h2>Recent notices</h2><span className="notice-count">2 new</span></div>
          <div className="notice"><span className="notice-dot" /><div><b>Class schedule update</b><p>Check the updated course routine.</p><small>Today · Academic Office</small></div></div>
          <div className="notice"><span className="notice-dot purple-dot" /><div><b>Project submission reminder</b><p>Review the latest project instructions.</p><small>Yesterday · Course Teacher</small></div></div>
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value, icon }) {
  return <div className="stat-card"><span>{icon}</span><div><strong>{value}</strong><small>{label}</small></div></div>;
}

function Resources() {
  const [filter, setFilter] = useState("All");
  const resources = [
    { name: "Software Engineering - Lecture 01", type: "PDF", course: "CSE 4104", category: "Lecture Notes" },
    { name: "Database Design Notes", type: "PDF", course: "CSE 3202", category: "Lecture Notes" },
    { name: "Network Fundamentals", type: "PDF", course: "CSE 3301", category: "Study Materials" }
  ];
  const visible = filter === "All" ? resources : resources.filter(r => r.category === filter);
  return <main className="page-wrap"><span className="eyebrow">LEARNING LIBRARY</span><h1>Academic Resources</h1><p className="muted">Find and organize your course materials.</p>
    <div className="filter-row">{["All", "Lecture Notes", "Study Materials"].map(f => <button key={f} onClick={() => setFilter(f)} className={filter === f ? "filter active-filter" : "filter"}>{f}</button>)}</div>
    <div className="resource-list">{visible.map((r, i) => <div className="resource-item" key={r.name}><span className="pdf-icon">PDF</span><div><b>{r.name}</b><small>{r.course} · {r.category}</small></div><span className="file-type">{r.type}</span><button className="secondary-btn small-btn">View</button></div>)}</div>
    <p className="hint">Demo content: file upload and cloud storage will be connected during backend development.</p>
  </main>;
}

function AIAssistant() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([{ from: "ai", text: "Hello! I am your AI Study Assistant. Ask me an academic question to get started." }]);
  function send(e) {
    e.preventDefault();
    if (!question.trim()) return;
    setMessages([...messages, { from: "user", text: question.trim() }, { from: "ai", text: "This is a frontend demo. The AI service will be connected through the backend API in a later development phase." }]);
    setQuestion("");
  }
  return <main className="page-wrap"><span className="eyebrow">SMART LEARNING SUPPORT</span><h1>AI Study Assistant</h1><p className="muted">Ask questions and get help with academic topics.</p>
    <section className="chat-panel"><div className="chat-head"><span className="ai-avatar">✦</span><div><b>Study Assistant</b><small><span className="online-dot" /> Demo interface</small></div></div>
      <div className="messages">{messages.map((m, i) => <div key={i} className={`message ${m.from}`}>{m.text}</div>)}</div>
      <form className="chat-form" onSubmit={send}><input value={question} onChange={e => setQuestion(e.target.value)} placeholder="Ask an academic question..." /><button className="primary-btn" type="submit">Send</button></form>
    </section>
    <p className="hint">AI responses are not connected yet. API integration will be implemented in the backend phase.</p>
  </main>;
}

function Auth({ mode, setPage }) {
  const isRegister = mode === "Register";
  return <main className="auth-wrap"><section className="auth-card"><span className="brand-mark large-mark">C</span><span className="eyebrow">{isRegister ? "JOIN THE COMMUNITY" : "WELCOME BACK"}</span><h1>{isRegister ? "Create your account" : "Sign in to CampusConnect"}</h1><p className="muted">{isRegister ? "Start your university learning journey." : "Access your learning space."}</p>
    {isRegister && <label>Full name<input placeholder="Enter your full name" /></label>}
    <label>Email address<input type="email" placeholder="name@university.edu" /></label>
    <label>Password<input type="password" placeholder="Enter your password" /></label>
    {isRegister && <label>Role<select defaultValue="Student"><option>Student</option><option>Teacher</option></select></label>}
    <button className="primary-btn full-btn" onClick={() => setPage("Dashboard")}>{isRegister ? "Create account (demo)" : "Login (demo)"}</button>
    <p className="auth-switch">{isRegister ? "Already have an account?" : "New to CampusConnect?"} <button className="text-btn" onClick={() => setPage(isRegister ? "Login" : "Register")}>{isRegister ? "Login" : "Create account"}</button></p>
  </section></main>;
}

function Profile() {
  return <main className="page-wrap"><span className="eyebrow">ACCOUNT SETTINGS</span><h1>My Profile</h1><section className="panel profile-panel"><div className="avatar">AZ</div><div><h2>Student Name</h2><p className="muted">Student · University</p></div><button className="secondary-btn">Edit profile</button><div className="profile-details"><div><small>Full name</small><b>Student Name</b></div><div><small>Email</small><b>student@example.com</b></div><div><small>Department</small><b>Computer Science and Engineering</b></div></div></section><p className="hint">Sample profile information. Replace it with authenticated user data when backend integration is ready.</p></main>;
}

export default function App() {
  const [page, setPage] = useState("Home");
  return <><Header page={page} setPage={setPage} />
    {page === "Home" && <Home setPage={setPage} />}
    {page === "Dashboard" && <Dashboard />}
    {page === "Resources" && <Resources />}
    {page === "AI Assistant" && <AIAssistant />}
    {page === "Login" && <Auth mode="Login" setPage={setPage} />}
    {page === "Register" && <Auth mode="Register" setPage={setPage} />}
    {page === "Profile" && <Profile />}
    <footer><span>© 2026 CampusConnect</span><span>AI-Powered University Learning Platform</span></footer>
  </>;
}