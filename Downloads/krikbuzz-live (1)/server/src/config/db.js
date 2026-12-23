
import dns from 'node:dns';
import mongoose from 'mongoose';

// Use public DNS servers for MongoDB Atlas SRV lookup
dns.setServers(['1.1.1.1', '8.8.8.8']);

export async function connectDB(uri) {
  if (!uri) {
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
  });

  console.log(`MongoDB connected: ${mongoose.connection.name}`);
}
