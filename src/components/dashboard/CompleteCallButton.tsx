import React from 'react';
import { Phone, Loader2 } from 'lucide-react';
import { Button } from "@/components/ui/button";

interface CompleteCallButtonProps {
  onClick: () => void;
  disabled?: boolean;
  isLoading?: boolean;
  loadingText?: string;
}

const CompleteCallButton: React.FC<CompleteCallButtonProps> = ({ 
  onClick, 
  disabled = false, 
  isLoading = false,
  loadingText = "Processing..."
}) => {
  return (
    <Button 
      className="w-full bg-green-500 hover:bg-green-600 disabled:bg-green-300 disabled:cursor-not-allowed text-white py-2 shadow-sm rounded-lg" 
      onClick={onClick}
      disabled={disabled || isLoading}
    >
      {isLoading ? (
        <>
          <Loader2 className="mr-2 w-4 h-4 animate-spin" />
          <span className="text-sm font-medium">{loadingText}</span>
        </>
      ) : (
        <>
          <Phone className="mr-2 w-4 h-4" />
          <span className="text-sm font-semibold">Complete Call</span>
        </>
      )}
    </Button>
  );
};

export default CompleteCallButton;