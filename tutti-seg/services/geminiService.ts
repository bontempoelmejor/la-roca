
import { GoogleGenAI, Type } from "@google/genai";

// Initialize with named parameter as per guidelines
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

export const analyzeFaceMatch = async (currentFrameBase64: string, authorizedUsers: string[]) => {
  // Since we are doing "continuous" recognition in a web demo environment,
  // we use Gemini to simulate the embedding comparison logic.
  // In a real production app, this would be a local TensorFlow.js/FaceNet implementation.
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: {
        parts: [
          { text: `Analyze the face in this image. Is it one of these users: ${authorizedUsers.join(', ')}? 
            Return a JSON object with: 
            "matched": boolean, 
            "userName": string (or null), 
            "confidence": number (0-100). 
            If no face is present, return matched: false, confidence: 0.` },
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: currentFrameBase64.split(',')[1] || currentFrameBase64
            }
          }
        ]
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            matched: { type: Type.BOOLEAN },
            userName: { type: Type.STRING, nullable: true },
            confidence: { type: Type.NUMBER }
          },
          required: ['matched', 'confidence']
        }
      }
    });

    // Extract text directly from property as per guidelines
    const text = response.text || '{}';
    return JSON.parse(text);
  } catch (error) {
    console.error("Gemini analysis error:", error);
    return { matched: false, userName: null, confidence: 0 };
  }
};
