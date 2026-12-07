import mongoose from 'mongoose';

export const getMongoUri = () => {
  const configuredUri = process.env.MONGODB_URI?.trim();
  if (!configuredUri) {
    throw new Error('MONGODB_URI is not configured');
  }
  return configuredUri;
};

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(getMongoUri());
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error(`Error: ${error}`);
    process.exit(1);
  }
};

export default connectDB;