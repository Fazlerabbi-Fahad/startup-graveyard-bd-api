import mongoose from 'mongoose';
import { RISK_CONFIG_ID, RISK_INPUT_KEYS } from '../constants/riskChecker.js';

const { Schema } = mongoose;
const str = { type: String, trim: true };

const optionSchema = new Schema(
  {
    key: { ...str, required: true },
    label: { ...str, required: true },
    active: { type: Boolean, default: true },
    // Only used on `dependencies` options: the risk theme this dependency points at ('' = none).
    theme: { ...str, default: '' },
  },
  { _id: false },
);

/**
 * Everything the risk checker shares between cases: questions, options, themes and the dependency -> theme map.
 * A single document (_id "default"), so one save is atomic. Array order is display order.
 * MongoDB has no foreign keys: services/riskChecker.js blocks removing an option or theme that a case still uses.
 */
const riskCheckerConfigSchema = new Schema(
  {
    _id: { type: String, default: RISK_CONFIG_ID },
    inputs: {
      type: [
        new Schema(
          {
            key: { type: String, enum: RISK_INPUT_KEYS, required: true },
            label: { ...str, required: true },
            weight: { type: Number, required: true, min: 0.1, max: 100 },
            options: { type: [optionSchema], default: [] },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    themes: {
      type: [
        new Schema(
          {
            key: { ...str, required: true },
            label: { ...str, required: true },
            question: { ...str, required: true },
            active: { type: Boolean, default: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { collection: 'riskcheckerconfigs', timestamps: true, toJSON: { versionKey: false }, toObject: { versionKey: false } },
);

export const RiskCheckerConfig = mongoose.models.RiskCheckerConfig || mongoose.model('RiskCheckerConfig', riskCheckerConfigSchema);
