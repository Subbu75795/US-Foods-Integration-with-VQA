import React from 'react';
import { useNavigate } from 'react-router-dom';

const FloatingFooter: React.FC = () => {
    const navigate = useNavigate();

    const handleGenAIClick = () => {
        navigate('/team'); // Route to the team page
    };

    return (
        <footer
            className="footer fixed bottom-0 left-0 w-full flex-shrink-0 px-4"
            style={{
                backgroundColor: 'rgb(16 24 39)',
                backdropFilter: 'blur(8px)',
                fontSize: '0.75rem',
                lineHeight: 1,
                height: 24,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '16px',
                color: 'hsl(0, 0%, 90.9%)',
                zIndex: 50,
            }}
        >
            <p style={{ margin: 0 }}>© 2026 Wipro. All rights reserved.</p>
            <span style={{ color: '#4b5563' }}>|</span>
            <span
                className="text-[10px] text-blue-400 font-medium cursor-pointer hover:underline hover:text-blue-300 transition-colors duration-200"
                onClick={handleGenAIClick}
                role="button"
                tabIndex={0}
                aria-label="View GenAI Foundry Team"
            >
                Developed by GenAI Foundry
            </span>
        </footer>
    );
};

export default FloatingFooter;
