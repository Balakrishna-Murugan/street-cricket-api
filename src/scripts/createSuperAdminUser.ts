import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { Player } from '../models/player.model';
import connectDB from '../config/database';

const createSuperAdminUser = async () => {
  try {
    const username = process.env.INITIAL_SUPERADMIN_USERNAME;
    const password = process.env.INITIAL_SUPERADMIN_PASSWORD;
    const email = process.env.INITIAL_SUPERADMIN_EMAIL;
    if (!username || !password || !email) {
      throw new Error('Set INITIAL_SUPERADMIN_USERNAME, INITIAL_SUPERADMIN_PASSWORD, and INITIAL_SUPERADMIN_EMAIL before running this script');
    }

    await connectDB();

    // Check if superadmin user already exists
    const existingSuperAdmin = await Player.findOne({ username });
    if (existingSuperAdmin) {
      console.log('SuperAdmin user already exists');
      return;
    }

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Create superadmin user
    const superAdminUser = await Player.create({
      name: 'Super Administrator',
      username,
      email,
      password: hashedPassword,
      age: 35,
      role: 'all-rounder',
      userRole: 'superadmin',
      isGuest: false
    });

    console.log('SuperAdmin user created successfully:', {
      id: superAdminUser._id,
      username: superAdminUser.username,
      email: superAdminUser.email,
      role: superAdminUser.userRole
    });

  } catch (error) {
    console.error('Error creating superadmin user:', error);
  } finally {
    await mongoose.connection.close();
  }
};

// Run the script
createSuperAdminUser();
