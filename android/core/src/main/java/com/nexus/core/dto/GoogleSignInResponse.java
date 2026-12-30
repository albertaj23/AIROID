package com.nexus.core.dto;

/** A session, or (when {@code offerSignup} was sent) an offer to create the account. */
public class GoogleSignInResponse extends LoginResponse {
    public GoogleSignupOffer signup;
}
