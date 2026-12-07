const userModel = require("../models/user.model");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const asyncHandler = require("../utils/asynchandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");

const TOKEN_LIFETIME_DAYS = 7;
const TOKEN_EXPIRATION = `${TOKEN_LIFETIME_DAYS}d`;
const TOKEN_COOKIE_MAX_AGE = TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000;

function tokenCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  };
}

function publicUser({ _id, username, email, role, createdAt, updatedAt }) {
  return {
    _id,
    username,
    email,
    role,
    createdAt,
    updatedAt,
  };
}

const registerUser = asyncHandler(async (req, res) => {
  const { username, email, password } = req.body;

  if (!username || !email || !password) {
    throw new ApiError(400, "All fields are required");
  }

  const isUserAlreadyExists = await userModel.findOne({
    $or: [{ username }, { email }],
  });

  if (isUserAlreadyExists) {
    return res.status(409).json({ message: "User already exists" });
  }

  const hash = await bcrypt.hash(password, 10);
  const user = await userModel.create({
    username,
    email,
    password: hash,
    role: "user",
  });
  const token = jwt.sign(
    {
      id: user._id,
      role: user.role,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: TOKEN_EXPIRATION,
    },
  );
  res.cookie("token", token, {
    ...tokenCookieOptions(),
    maxAge: TOKEN_COOKIE_MAX_AGE,
  });

  return res
    .status(201)
    .json(
      new ApiResponse(201, publicUser(user), "User registered successfully"),
    );
});

async function loginUser(req, res) {
  const { username, email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      message: "Email and password are required",
    });
  }

  const user = await userModel.findOne({ email }).select("+password");

  if (!user) {
    throw new ApiError(404, "User not found");
  }
  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    return res.status(401).json({ message: "Invalid creds" });
  }
  const token = jwt.sign(
    {
      id: user._id,
      role: user.role,
    },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_EXPIRATION },
  );

  res.cookie("token", token, {
    ...tokenCookieOptions(),
    maxAge: TOKEN_COOKIE_MAX_AGE,
  });
  return res
    .status(200)
    .json(new ApiResponse(200, publicUser(user), "Login successful"));
}

async function logoutUser(req, res) {
  res.clearCookie("token", tokenCookieOptions());
  res.status(200).json({ message: "User logged out successfully " });
}

const getProfile = asyncHandler(async (req, res) => {
  const user = await userModel.findById(req.user.id).select("_id username email role createdAt updatedAt");

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  return res
    .status(200)
    .json(
      new ApiResponse(200, publicUser(user), "Profile fetched successfully"),
    );
});

const updateProfile = asyncHandler(async (req, res) => {
  const { username, email } = req.body;

  const user = await userModel.findById(req.user.id);

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  if (username !== undefined) {
    if (typeof username !== "string" || username.trim().length < 3) {
      throw new ApiError(400, "Username must contain at least 3 characters");
    }

    const normalizedUsername = username.trim();

    const existingUsername = await userModel.findOne({
      username: normalizedUsername,
      _id: { $ne: user._id },
    });

    if (existingUsername) {
      throw new ApiError(409, "Username already exists");
    }

    user.username = normalizedUsername;
  }

  if (email !== undefined) {
    if (typeof email !== "string") {
      throw new ApiError(400, "Invalid email address");
    }

    const normalizedEmail = email.trim().toLowerCase();

    const emailRegex = /^\S+@\S+\.\S+$/;

    if (!emailRegex.test(normalizedEmail)) {
      throw new ApiError(400, "Invalid email address");
    }

    const existingEmail = await userModel.findOne({
      email: normalizedEmail,
      _id: { $ne: user._id },
    });

    if (existingEmail) {
      throw new ApiError(409, "Email already exists");
    }

    user.email = normalizedEmail;
  }

  try {
    await user.save();
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(409, "Username or email already exists");
    }

    throw error;
  }

  return res
    .status(200)
    .json(
      new ApiResponse(200, publicUser(user), "Profile updated successfully"),
    );
});

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
  getProfile,
  updateProfile,
};
