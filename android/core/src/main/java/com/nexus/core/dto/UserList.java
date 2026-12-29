package com.nexus.core.dto;

/** GET /users (admin). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UserList {
    public java.util.List<User> items;
    public MailStatus mail;
}
