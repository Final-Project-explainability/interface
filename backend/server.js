// server.js

require("dotenv").config(); // Load environment variables early

const express = require("express");
const { createClient } = require("@supabase/supabase-js");
const cors = require("cors");
const bodyParser = require("body-parser");
const morgan = require("morgan");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { sendEmail } = require("./utils/emailService");  // Utility for sending emails


// Dynamically require bcrypt or fallback to bcryptjs
let bcrypt;
try {
  bcrypt = require("bcrypt");
  console.log("✅ Using native bcrypt");
} catch (err) {
  bcrypt = require("bcryptjs");
  console.warn("⚠️ Falling back to bcryptjs");
}

const dotenv = require("dotenv");
dotenv.config();


const SECRET_KEY = process.env.JWT_SECRET || "defaultsecretkey";
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.warn("⚠️ Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
}

const supabase = supabaseUrl && supabaseServiceRoleKey
  ? createClient(supabaseUrl, supabaseServiceRoleKey)
  : null;

const USER_SELECT = [
  "id",
  "username",
  "full_name",
  "title",
  "license_id",
  "specialty",
  "phone_number",
  "status",
  "gender",
  "email",
  "profile_picture_url",
  "is_admin",
  "password_hash",
].join(",");

function requireSupabase() {
  if (!supabase) {
    throw new Error("Supabase is not configured");
  }
  return supabase;
}

function toApiUser(row, includePassword = false) {
  if (!row) return null;

  const user = {
    _id: row.id,
    username: row.username,
    fullName: row.full_name,
    title: row.title,
    licenseId: row.license_id,
    specialty: row.specialty,
    phoneNumber: row.phone_number,
    status: row.status,
    gender: row.gender,
    email: row.email,
    profilePictureUrl: row.profile_picture_url,
    isAdmin: row.is_admin,
  };

  if (includePassword) {
    user.password = row.password_hash;
  }

  return user;
}

async function toDbUser(input, hashPassword = false) {
  const user = {};

  if (input.username !== undefined) user.username = input.username;
  if (input.fullName !== undefined) user.full_name = input.fullName;
  if (input.title !== undefined) user.title = input.title;
  if (input.licenseId !== undefined) user.license_id = input.licenseId || null;
  if (input.specialty !== undefined) user.specialty = input.specialty || null;
  if (input.phoneNumber !== undefined) user.phone_number = input.phoneNumber || null;
  if (input.status !== undefined) user.status = input.status;
  if (input.gender !== undefined) user.gender = input.gender;
  if (input.email !== undefined) user.email = input.email || null;
  if (input.profilePictureUrl !== undefined) user.profile_picture_url = input.profilePictureUrl || null;
  if (input.isAdmin !== undefined) user.is_admin = input.isAdmin;

  if (input.password !== undefined) {
    user.password_hash = hashPassword
      ? await bcrypt.hash(input.password, 10)
      : input.password;
  }

  return user;
}

async function findUserById(id) {
  const { data, error } = await requireSupabase()
    .from("users")
    .select(USER_SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

async function findUserByUsername(username) {
  const { data, error } = await requireSupabase()
    .from("users")
    .select(USER_SELECT)
    .ilike("username", username)
    .maybeSingle();

  if (error) throw error;
  return data;
}

// Initialize Express App
const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(morgan("dev"));

app.get("/", (req, res) => {
  res.json({ status: "ok", service: "mediclear-backend" });
});

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
  const token = req.headers["authorization"]?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Access denied" });

  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) return res.status(403).json({ error: "Invalid token" });
    req.user = user;
    next();
  });
};


// --- ROUTES ---


// User Login Route
app.post("/login", async (req, res) => {
  const { username, password } = req.body;

  try {
    // Attempt to find the user by username
    const user = await findUserByUsername(username);
    if (!user) return res.status(404).json({ error: "User not found" });

    // Compare the provided password with the stored hashed password
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    // Generate JWT token upon successful authentication
    const token = jwt.sign(
      { id: user.id, username: user.username },
      SECRET_KEY,
      { expiresIn: "1h" }
    );

    // Return token and user details to the client (excluding password)
    res.json({
      token,
      user: {
        ...toApiUser(user),
      },
    });
  } catch (error) {
    console.error("Error during login:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

// Token verification route
app.get("/auth/verify", authenticateToken, (req, res) => {
  res.json({ message: "User authenticated", user: req.user });
});

// Get all users
app.get("/users", authenticateToken, async (req, res) => {
  try {
    const { data, error } = await requireSupabase()
      .from("users")
      .select(USER_SELECT)
      .order("username");

    if (error) throw error;
    res.json(data.map((user) => toApiUser(user, true)));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

// Add new user
app.post("/users", async (req, res) => {
  try {
    const newUser = await toDbUser(req.body, true);
    const { data, error } = await requireSupabase()
      .from("users")
      .insert(newUser)
      .select(USER_SELECT)
      .single();

    if (error) throw error;
    res.status(201).json(toApiUser(data, true));
  } catch (error) {
    console.error("Error adding user:", error);
    res.status(500).json({ error: "Failed to add user" });
  }
});

// Update password (authenticated user)
app.patch("/users/:id/password", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body;

    // Find user by ID
    const user = await findUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    // Compare the current password with the stored (hashed) password
    const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: "Incorrect current password" });
    }

    const { error } = await requireSupabase()
      .from("users")
      .update({ password_hash: await bcrypt.hash(newPassword, 10) })
      .eq("id", id);

    if (error) throw error;

    res.json({ success: true, message: "Password updated successfully" });
  } catch (error) {
    console.error("❌ Error updating password:", error);
    res.status(500).json({ success: false, message: "Failed to update password" });
  }
});

// Toggle user status (active/inactive)
app.patch("/users/:id/status", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params; // Extract user ID from the URL
    const user = await findUserById(id); // Find the user by ID

    if (!user) {
      return res.status(404).json({ error: "User not found" }); // Return error if user is not found
    }

    // Toggle the user's status between "active" and "inactive"
    const nextStatus = user.status === "active" ? "inactive" : "active";
    const { data, error } = await requireSupabase()
      .from("users")
      .update({ status: nextStatus })
      .eq("id", id)
      .select(USER_SELECT)
      .single();

    if (error) throw error;
    res.json({ message: "User status updated", user: toApiUser(data, true) }); // Send confirmation response
  } catch (error) {
    console.error("Error updating user status:", error);
    res.status(500).json({ error: "Failed to update user status" }); // Handle any errors
  }
});

// Update user profile (protected)
app.patch("/users/:id/updateDetails", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body; // Get the updated data from the request body

    // Prevent updating the password directly here for security reasons
    if (updates.password) {
      return res.status(400).json({ error: "Password update is not allowed here" });
    }

    const dbUpdates = await toDbUser(updates);
    const { data: updatedUser, error } = await requireSupabase()
      .from("users")
      .update(dbUpdates)
      .eq("id", id)
      .select(USER_SELECT)
      .maybeSingle();

    if (error) throw error;

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({ message: "User updated successfully", user: toApiUser(updatedUser) });
  } catch (error) {
    console.error("Error updating user profile:", error);
    res.status(500).json({ error: "Failed to update user profile" });
  }
});

// Delete user by ID
app.delete("/users/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params; // Extract user ID from the URL

    const { data: deletedUser, error } = await requireSupabase()
      .from("users")
      .delete()
      .eq("id", id)
      .select(USER_SELECT)
      .maybeSingle();

    if (error) throw error;

    if (!deletedUser) {
      return res.status(404).json({ error: "User not found" }); // If the user doesn't exist, return 404
    }

    // Return success message along with the deleted user data
    res.json({ message: "User deleted successfully", deletedUser: toApiUser(deletedUser, true) });
  } catch (error) {
    console.error("Error deleting user:", error);
    res.status(500).json({ error: "Failed to delete user" }); // Handle server error
  }
});

// Get user details by ID (without password)
app.get("/user/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params; // Extract the user ID from the URL
    const user = await findUserById(id); // Find user by ID and exclude password from the result

    if (!user) {
      return res.status(404).json({ error: "User not found" }); // Return 404 if the user doesn't exist
    }

    res.json(toApiUser(user)); // Return user data to the frontend
  } catch (error) {
    console.error("Error fetching user details:", error);
    res.status(500).json({ error: "Failed to fetch user details" }); // Handle unexpected errors
  }
});

// Check if username is available (case-insensitive)
app.get("/users/check-username/:username", async (req, res) => {
  try {
    const { username } = req.params;

    // Search for username, case-insensitive (ignoring uppercase/lowercase differences)
    const existingUser = await findUserByUsername(username);

    if (existingUser) {
      return res.json({ available: false, message: "Username is already taken" });
    }

    res.json({ available: true, message: "Username is available" });
  } catch (error) {
    console.error("Error checking username:", error);
    res.status(500).json({ error: "Server error while checking username" });
  }
});

// Check license availability (excluding current user if needed)
app.get("/users/check-license/:licenseId", async (req, res) => {
  try {
    const { licenseId } = req.params;
    const { userId } = req.query;

    if (!licenseId) {
      return res.status(400).json({ error: "License ID is required" });
    }

    const { data: existingUser, error } = await requireSupabase()
      .from("users")
      .select(USER_SELECT)
      .eq("license_id", licenseId)
      .maybeSingle();

    if (error) throw error;

    if (existingUser && existingUser.id !== userId) {
      return res.json({ available: false, message: "License ID is already taken" });
    }

    res.json({ available: true, message: "License ID is available" });
  } catch (error) {
    console.error("Error checking license ID:", error);
    res.status(500).json({ error: "Server error while checking license ID" });
  }
});

// Admin resets another user's password
app.patch("/users/:id/reset-password", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body;

    // Find user by ID
    const user = await findUserById(id);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const { error } = await requireSupabase()
      .from("users")
      .update({ password_hash: await bcrypt.hash(newPassword, 10) })
      .eq("id", id);

    if (error) throw error;

    res.json({ success: true, message: "Password reset successfully" });
  } catch (error) {
    console.error("Error resetting password:", error);
    res.status(500).json({ success: false, message: "Failed to reset password" });
  }
});

// Password recovery via email
app.post("/recover-password", async (req, res) => {
  const { username, email } = req.body;

  console.log("🔹 Recover password request received:", { username, email });

  if (!username || !email) {
    console.warn("⚠️ Missing username or email");
    return res.status(400).json({ success: false, message: "Username or email incorrect." });
  }

  try {
    const user = await findUserByUsername(username.toLowerCase());

    if (!user) {
      console.warn("⚠️ User not found:", username);
    } else if (!user.email || user.email.toLowerCase() !== email.toLowerCase()) {
      console.warn("⚠️ Email mismatch for user:", { userEmail: user.email, inputEmail: email });
    }

    if (!user || !user.email || user.email.toLowerCase() !== email.toLowerCase()) {
      await new Promise((resolve) => setTimeout(resolve, 1000));

      return res.status(400).json({
        success: false,
        reason: !user ? "user-not-found" : !user.email ? "no-email" : "email-mismatch",
        message: "Username or email incorrect.",
      });
    }


    console.log("✅ User verified, proceeding with password reset:", user.username);

    const newPasswordPlain = crypto.randomBytes(6).toString("base64").replace(/[+/=]/g, "").slice(0, 10);
    console.log("🔑 Generated new password:", newPasswordPlain);

    const { error: passwordUpdateError } = await requireSupabase()
      .from("users")
      .update({ password_hash: await bcrypt.hash(newPasswordPlain, 10) })
      .eq("id", user.id);

    if (passwordUpdateError) throw passwordUpdateError;
    console.log("✅ Password updated for user:", user.username);

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; color: #333; padding: 20px;">
        <!-- TODO: replace the logo image after uploading to GitHub -->
        <img src="https://mediclear.cs.bgu.ac.il//static/img/MediClear-logoName.6591a19f.png" alt="MediClear ICU" style="height: 80px; margin-bottom: 20px;" />
        <h2 style="color: #009688;">Your password has been reset</h2>
        <p>Hello ${user.full_name},</p>
        <p>Your password has been reset as requested. Your new password is:</p>
        <div style="background: #f3f3f3; padding: 10px; border-radius: 8px; font-size: 18px; font-weight: bold;">
          ${newPasswordPlain}
        </div>
        <p>Please log in and change it as soon as possible.</p>
        <br/>
        <a href="https://mediclear.cs.bgu.ac.il/" style="display: inline-block; padding: 10px 20px; background: #009688; color: white; text-decoration: none; border-radius: 5px;">Go to MediClear Website for Login</a>
        <br/><br/>
        <p style="font-size: 12px; color: #777;">This is an automated message. Please do not reply.</p>
      </div>
    `;


    const mailSent = await sendEmail({
      to: user.email,
      subject: "MediClear ICU - Password Reset",
      text: `Hello ${user.full_name}, your password has been reset. New password: ${newPasswordPlain}`,
      html: htmlContent,
    });

    if (!mailSent) {
      console.error("❌ Failed to send email to:", user.email);
      return res.status(500).json({ success: false, message: "Password recovery failed." });
    }

    console.log("📧 Email successfully sent to:", user.email);
    res.json({ success: true, message: "If the details are correct, you will receive an email shortly." });

  } catch (error) {
    console.error("❌ Recover password error:", error);
    res.status(500).json({ success: false, message: "Password recovery failed." });
  }
});



// Start the server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () =>
  console.log(`Server running on http://localhost:${PORT}`)
);




