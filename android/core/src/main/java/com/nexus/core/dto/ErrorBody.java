package com.nexus.core.dto;

import java.util.Map;

/** Error body: {code, message, details?, requestId?}. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ErrorBody {
    public String code;
    public String message;
    public Map<String, Object> details;
    public String requestId;
}
