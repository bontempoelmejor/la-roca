
import React from 'react';

export const ArgentinaFlag: React.FC = () => {
  return (
    <div className="flex flex-col w-32 h-20 mb-4 neon-blue opacity-80">
      <div className="h-1/3 bg-[#74ACDF]"></div>
      <div className="h-1/3 bg-white flex items-center justify-center relative">
        <div className="w-5 h-5 rounded-full bg-[#F6B40E] border border-yellow-700 shadow-[0_0_10px_#F6B40E]"></div>
      </div>
      <div className="h-1/3 bg-[#74ACDF]"></div>
    </div>
  );
};
