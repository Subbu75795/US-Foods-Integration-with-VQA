import React from "react";
import CommonHeader from '../components/common/CommonHeader';
import FloatingFooter from '../components/common/FloatingFooter';

const people = [
  {
    name: "Ravi Shankar A V",
    role: "Consultant",
    description: "Drives innovative engineering solutions and bridges client needs with business strategy.",
    photo: "https://ui-avatars.com/api/?name=Ravi+Shankar+A+V&background=1e40af&color=ffffff&size=200"
  },
  {
    name: "Ravula Gowtham Reddy",
    role: "Project Engineer",
    description: "Expert in process optimization and fullstack development, helping deliver flawless project execution.",
    photo: "https://ui-avatars.com/api/?name=Ravula+Gowtham+Reddy&background=1e40af&color=ffffff&size=200"
  },
  {
    name: "BEKKAM SATISH",
    role: "Project Engineer",
    description: "Focused on project management and engineering deliverables with great efficiency.",
    photo: "https://ui-avatars.com/api/?name=BEKKAM+SATISH&background=1e40af&color=ffffff&size=200"
  },
  {
    name: "Ashwin Koduri",
    role: "Developer",
    description: "Contributed to highly responsive React front-end, backend API integration, and advanced voice analysis features.",
    photo: "https://ui-avatars.com/api/?name=Ashwin+Koduri&background=059669&color=ffffff&size=200"
  },
  {
    name: "SWETHA VENKATARAMAN",
    role: "Developer",
    description: "Specialises in UI/UX design and frontend development using React and Tailwind CSS, ensuring optimal user engagement.",
    photo: "https://ui-avatars.com/api/?name=SWETHA+VENKATARAMAN&background=059669&color=ffffff&size=200"
  },
  {
    name: "Pentyala Sai Vijay Kumar",
    role: "Developer",
    description: "Works on backend services and data processing in Python and Flask, supporting robust data flows.",
    photo: "https://ui-avatars.com/api/?name=Pentyala+Sai+Vijay+Kumar&background=059669&color=ffffff&size=200"
  }
];

const getRoleBadge = (role) => {
  const r = role.trim().toLowerCase();
  if (r === 'consultant')
    return { bg: 'rgba(139,92,246,0.15)', color: '#a78bfa', border: '1px solid rgba(139,92,246,0.35)' };
  if (r === 'project engineer')
    return { bg: 'rgba(59,130,246,0.15)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.35)' };
  if (r === 'developer')
    return { bg: 'rgba(16,185,129,0.15)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.35)' };
  return { bg: 'rgba(255,255,255,0.08)', color: '#94a3b8', border: '1px solid rgba(255,255,255,0.12)' };
};

const TeamPage = () => {
  return (
    <div
      className="h-screen overflow-y-auto pb-20"
      style={{ background: 'linear-gradient(160deg, #0d1117 0%, #131c2e 100%)' }}
    >
      <CommonHeader />
      <div style={{ height: '80px' }} />

      {/* Header */}
      <div className="pt-32 md:pt-40 pb-12 px-6">
        <div className="max-w-6xl mx-auto text-center">
          <h1 className="text-5xl font-bold mb-4 tracking-tight" style={{ color: '#f1f5f9' }}>
            Our{' '}
            <span style={{
              background: 'linear-gradient(90deg, #60a5fa, #818cf8)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent'
            }}>
              Expert Team
            </span>
          </h1>
          <div
            className="w-24 h-1 mx-auto mb-6 rounded-full"
            style={{ background: 'linear-gradient(90deg, #3b82f6, #6366f1)' }}
          />
          <p className="text-xl max-w-3xl mx-auto leading-relaxed" style={{ color: 'rgba(255,255,255,0.5)' }}>
            Meet the talented professionals driving innovation and excellence in our GenAI initiatives
          </p>
        </div>
      </div>

      {/* Team Grid */}
      <div className="px-6 pb-24">
        <div className="max-w-7xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {people.map((person, idx) => {
              const badge = getRoleBadge(person.role);
              return (
                <div
                  key={idx}
                  className="group rounded-2xl p-8 transition-all duration-300"
                  style={{
                    background: 'linear-gradient(160deg, #131c2e 0%, #1e293b 100%)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    boxShadow: '0 4px 24px rgba(0,0,0,0.35)',
                  }}
                  onMouseEnter={e => {
                    e.currentTarget.style.border = '1px solid rgba(99,102,241,0.4)';
                    e.currentTarget.style.boxShadow = '0 8px 40px rgba(99,102,241,0.18)';
                    e.currentTarget.style.transform = 'translateY(-4px)';
                  }}
                  onMouseLeave={e => {
                    e.currentTarget.style.border = '1px solid rgba(255,255,255,0.08)';
                    e.currentTarget.style.boxShadow = '0 4px 24px rgba(0,0,0,0.35)';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  {/* Avatar */}
                  <div className="flex justify-center mb-6">
                    <div className="relative">
                      <div
                        className="absolute inset-0 rounded-full"
                        style={{
                          background: 'radial-gradient(circle, rgba(99,102,241,0.25) 0%, transparent 70%)',
                          transform: 'scale(1.35)',
                        }}
                      />
                      <img
                        src={person.photo}
                        alt={person.name}
                        className="relative w-24 h-24 rounded-full"
                        style={{
                          border: '3px solid rgba(99,102,241,0.5)',
                          boxShadow: '0 0 20px rgba(99,102,241,0.25)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Content */}
                  <div className="text-center">
                    <h3 className="text-xl font-bold mb-2" style={{ color: '#f1f5f9' }}>
                      {person.name}
                    </h3>

                    <div className="inline-flex items-center justify-center mb-4">
                      <span
                        className="px-4 py-1.5 rounded-full text-xs font-semibold"
                        style={{ background: badge.bg, color: badge.color, border: badge.border }}
                      >
                        {person.role}
                      </span>
                    </div>

                    <p className="text-sm leading-relaxed" style={{ color: 'rgba(255,255,255,0.45)' }}>
                      {person.description}
                    </p>
                  </div>

                  {/* Bottom accent bar on hover */}
                  <div
                    className="h-0.5 rounded-full mt-6 transform scale-x-0 group-hover:scale-x-100 transition-transform duration-300 origin-left"
                    style={{ background: 'linear-gradient(90deg, #3b82f6, #6366f1)' }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Footer accent line */}
      <div className="h-px" style={{ background: 'linear-gradient(90deg, #3b82f6, #6366f1, #8b5cf6)' }} />

      <FloatingFooter />
    </div>
  );
};

export default TeamPage;
